import type { FlowJobNode, Job, Queue } from 'bullmq';
import { QueueEvents } from 'bullmq';

import {
  DEFAULT_QUEUE_CONFIG,
  defineFlowService,
  FlowChildFailedError,
  FlowClient,
  parseOrThrow,
  type FlowChildOptions,
  type FlowParentJob,
  type QueueConfigMap,
} from '@libs/queue';
import {
  decodeEmbeddingResult,
  EMBEDDINGS_QUEUE_CONFIG,
  EMBEDDINGS_QUEUE_PREFIX,
  INDEXING_JOB_PRIORITY,
  type DecodedEmbedding,
  type DecodedEmbeddingResult,
  type EmbeddingsJobData,
} from '@platform/embeddings-contracts';

export type EmbeddingRequest = EmbeddingsJobData<'embed'>;

/** Options for the embedding job itself (see `FlowChildOptions`). */
export type EmbeddingJobOptions = FlowChildOptions;

/** The app's own job that runs once the embedding finishes, typed by its queue config. */
export type EmbeddingParentJob<
  C extends QueueConfigMap,
  K extends keyof C,
> = FlowParentJob<C, K>;

/** One query's embedding, from `embedQuery`. */
export type QueryEmbedding = DecodedEmbedding &
  Pick<DecodedEmbeddingResult, 'model' | 'dimensions'>;

/** The embedding job failed after all attempts and its parent was set to run anyway. */
export class EmbeddingFailedError extends FlowChildFailedError {
  override readonly name = 'EmbeddingFailedError';
}

/** `embed()` got no result in time, e.g. because the worker is down or busy with a long job. */
export class EmbeddingTimeoutError extends Error {
  override readonly name = 'EmbeddingTimeoutError';
}

/** `embed()`'s job failed. */
export class EmbeddingRequestError extends Error {
  override readonly name = 'EmbeddingRequestError';
}

export const DEFAULT_EMBED_TIMEOUT_MS = 10_000;

const embeddings = defineFlowService({
  label: 'embedding',
  prefix: EMBEDDINGS_QUEUE_PREFIX,
  queue: EMBEDDINGS_QUEUE_CONFIG.embed,
  // Indexing yields to queries, which `embed()` adds without a priority.
  defaultJobOptions: {
    ...DEFAULT_QUEUE_CONFIG,
    priority: INDEXING_JOB_PRIORITY,
  },
  failedError: EmbeddingFailedError,
});

/**
 * Embeds text on the embeddings worker: as BullMQ flows for indexing, where the app's own job runs
 * with the vectors once they're ready, or with `embed()`/`embedQuery()` for a search that waits.
 */
export class EmbeddingsClient {
  private queueEvents?: Promise<QueueEvents>;

  constructor(
    private readonly flows: FlowClient,
    /** The worker's queue, under its prefix but on the app's Redis connection. */
    private readonly queue: Queue,
  ) {}

  async onModuleDestroy() {
    const queueEvents = await this.queueEvents?.catch(() => undefined);
    await queueEvents?.close();
  }

  /**
   * Embeds `request`, then runs `parent` in the app's own queue. Read the vectors in the parent's
   * processor with `getResult(job)`.
   *
   * @example
   * await embeddings.addFlow({
   *   idempotencyKey: `messages-${firstMessageId}`,
   *   request: { inputs: messages.map((message) => message.content) },
   *   parent: {
   *     queueConfig: MY_QUEUE_CONFIG,
   *     queueKey: 'storeEmbeddings',
   *     data: { messageIds: messages.map((message) => message.id) },
   *   },
   * });
   */
  public async addFlow<C extends QueueConfigMap, K extends keyof C>({
    idempotencyKey,
    request,
    parent,
    jobOptions,
  }: {
    /**
     * Makes adding the flow again a no-op while its jobs are still in Redis (e.g. when the job
     * that adds it retries). Used as both jobs' ID, so it can't contain ':'.
     */
    idempotencyKey?: string;
    request: EmbeddingRequest;
    parent: EmbeddingParentJob<C, K>;
    jobOptions?: Omit<EmbeddingJobOptions, 'jobId'>;
  }): Promise<{ parentJobId: string; embeddingJobId: string }> {
    const { parentJobId, node } = await this.flows.addFlow({
      idempotencyKey,
      parent,
      children: [this.child(request, jobOptions)],
    });
    const embeddingJobId = node.children?.[0]?.job.id;
    if (!embeddingJobId) {
      throw new Error('Flow was added without an embedding job ID');
    }
    return { parentJobId, embeddingJobId };
  }

  /**
   * Builds the embedding job as a flow child, for flows `addFlow` doesn't cover (e.g. a parent
   * with other children too). A parent can have at most one embedding child.
   */
  public child(
    request: EmbeddingRequest,
    options?: EmbeddingJobOptions,
  ): FlowJobNode {
    return embeddings.child(request, options);
  }

  /**
   * Reads the embedding result from inside the parent's processor, with each vector decoded.
   *
   * @throws EmbeddingFailedError if the embedding failed (only with `onFailure: 'run-parent'`).
   */
  public async getResult(parentJob: Job): Promise<DecodedEmbeddingResult> {
    return decodeEmbeddingResult(await embeddings.getResult(parentJob));
  }

  /**
   * Embeds `request` and waits for the vectors, for a caller that can't continue without them
   * (e.g. a search). Runs ahead of queued indexing jobs and isn't retried: by the time a retry
   * ran, whoever asked would have given up.
   *
   * @throws EmbeddingTimeoutError if there's no result within `timeoutMs`, which covers reaching
   * Redis and adding the job too. A job that hadn't started yet is removed.
   * @throws EmbeddingRequestError if the job fails.
   */
  public async embed(
    request: EmbeddingRequest,
    { timeoutMs = DEFAULT_EMBED_TIMEOUT_MS }: { timeoutMs?: number } = {},
  ): Promise<DecodedEmbeddingResult> {
    const { queueName, jobName, jobSchema, resultsSchema } =
      EMBEDDINGS_QUEUE_CONFIG.embed;
    const data = parseOrThrow(jobSchema, request, 'embedding request');
    const deadline = Date.now() + timeoutMs;
    const timedOut = (detail: string) =>
      new EmbeddingTimeoutError(
        `No embedding within ${timeoutMs}ms (${detail})`,
      );

    // Subscribed before the job is added, so its completion can't be missed.
    let queueEvents: QueueEvents;
    try {
      queueEvents = await beforeDeadline(
        this.getQueueEvents(queueName),
        deadline,
      );
    } catch (error) {
      throw error instanceof DeadlineExceeded
        ? timedOut('Redis not reachable')
        : error;
    }

    const adding = this.queue.add(jobName, data, {
      attempts: 1,
      // Kept a little while after finishing: waitUntilFinished reads the job if it finished
      // before it started listening.
      removeOnComplete: { age: 60 },
      removeOnFail: { age: 60 * 60 },
    });
    let job: Job;
    try {
      job = await beforeDeadline(adding, deadline);
    } catch (error) {
      if (!(error instanceof DeadlineExceeded)) throw error;
      // Nobody will read it if it's added after all.
      void adding.then((late) => late.remove()).catch(() => undefined);
      throw timedOut('job not added');
    }

    // BullMQ's own wait limit only cleans up its listeners: the deadline always passes first, so
    // a failed job's message (whatever it says) is never mistaken for a timeout.
    const finished = job.waitUntilFinished(queueEvents, timeoutMs);
    finished.catch(() => undefined);
    let result: unknown;
    try {
      result = await beforeDeadline(finished, deadline);
    } catch (error) {
      if (error instanceof DeadlineExceeded) {
        // Fails (and is ignored) once the job has started; its result is then just never read.
        void job.remove().catch(() => undefined);
        throw timedOut(`job ${job.id}`);
      }
      throw new EmbeddingRequestError(
        `Embedding job ${job.id} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return decodeEmbeddingResult(
      parseOrThrow(resultsSchema, result, 'embedding result'),
    );
  }

  /**
   * Embeds one search query with the index's `instruction`, and waits for it (see `embed`).
   * The documents it's compared against are embedded without an instruction.
   */
  public async embedQuery(
    query: string,
    {
      instruction,
      dimensions,
      timeoutMs,
    }: { instruction: string; dimensions?: number; timeoutMs?: number },
  ): Promise<QueryEmbedding> {
    const result = await this.embed(
      { inputs: [query], instruction, dimensions },
      { timeoutMs },
    );
    const [embedding] = result.embeddings;
    if (!embedding) {
      throw new EmbeddingRequestError('The embedding result had no vector');
    }
    return { ...embedding, model: result.model, dimensions: result.dimensions };
  }

  private getQueueEvents(queueName: string): Promise<QueueEvents> {
    this.queueEvents ??= (async () => {
      const queueEvents = new QueueEvents(queueName, {
        connection: this.queue.opts.connection,
        prefix: EMBEDDINGS_QUEUE_PREFIX,
      });
      await queueEvents.waitUntilReady();
      return queueEvents;
    })();
    // Try again next time rather than keep a connection that never came up.
    this.queueEvents.catch(() => {
      this.queueEvents = undefined;
    });
    return this.queueEvents;
  }
}

/** Thrown by `beforeDeadline` itself, so a timeout is never told apart by its message. */
class DeadlineExceeded extends Error {}

/** Settles like `promise`, or rejects with `DeadlineExceeded` once `deadline` (epoch ms) passes. */
function beforeDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new DeadlineExceeded()),
      Math.max(0, deadline - Date.now()),
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
