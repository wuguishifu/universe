import { Injectable } from '@nestjs/common';
import type { FlowJobNode, Job } from 'bullmq';

import {
  DEFAULT_QUEUE_CONFIG,
  defineFlowService,
  FlowChildFailedError,
  FlowClient,
  type FlowChildOptions,
  type FlowParentJob,
  type PipeStep,
  type QueueConfigMap,
} from '@libs/queue';
import {
  FFMPEG_QUEUE_CONFIG,
  FFMPEG_QUEUE_PREFIX,
  type FfmpegJobResult,
  type FfmpegRequest,
  type FfmpegRequestOrSkip,
} from '@platform/ffmpeg-contracts';

export type {
  FfmpegRequest,
  FfmpegRequestOrSkip,
  FfmpegSkip,
} from '@platform/ffmpeg-contracts';
export type FfmpegResult = FfmpegJobResult<'run'>;

/** Options for the ffmpeg job itself (see `FlowChildOptions`). */
export type FfmpegJobOptions = FlowChildOptions;

/** The ffmpeg job failed after all attempts and its parent was set to run anyway. */
export class FfmpegFailedError extends FlowChildFailedError {
  override readonly name = 'FfmpegFailedError';
}

const ffmpeg = defineFlowService({
  label: 'ffmpeg',
  prefix: FFMPEG_QUEUE_PREFIX,
  queue: FFMPEG_QUEUE_CONFIG.run,
  defaultJobOptions: DEFAULT_QUEUE_CONFIG,
  failedError: FfmpegFailedError,
});

/** Queues ffmpeg jobs on the ffmpeg worker as children of the app's own jobs. */
@Injectable()
export class FfmpegClient {
  constructor(private readonly flows: FlowClient) {}

  /**
   * Runs `request`'s ffmpeg steps, then `parent` in the app's own queue. Read the outputs in the
   * parent's processor with `getResult(job)`.
   *
   * @example
   * await ffmpeg.addFlow({
   *   idempotencyKey: clipId,
   *   request: {
   *     inputs: { clip: { type: 's3', bucket, key: `proxies/${clipId}.mp4` } },
   *     outputs: { trimmed: { type: 's3', bucket, key: `clips/${clipId}.mp4` } },
   *     steps: [{
   *       args: ['-ss', '12.5', '-to', '41', '-i', '{{ in:clip }}', '-c:v', 'h264_videotoolbox', '{{ out:trimmed }}'],
   *       expectedDurationMs: 28_500,
   *     }],
   *   },
   *   parent: { queueConfig: MY_QUEUE_CONFIG, queueKey: 'publish', data: { clipId } },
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
    request: FfmpegRequest;
    parent: FlowParentJob<C, K>;
    jobOptions?: Omit<FfmpegJobOptions, 'jobId'>;
  }): Promise<{ parentJobId: string; ffmpegJobId: string }> {
    const { parentJobId, node } = await this.flows.addFlow({
      idempotencyKey,
      parent,
      children: [this.child(request, jobOptions)],
    });
    const ffmpegJobId = node.children?.[0]?.job.id;
    if (!ffmpegJobId) {
      throw new Error('Flow was added without an ffmpeg job ID');
    }
    return { parentJobId, ffmpegJobId };
  }

  /**
   * Builds the ffmpeg job as a flow child, for flows `addFlow` doesn't cover (e.g. as a child of a
   * transcription that reads its output). A parent can have at most one ffmpeg child.
   */
  public child(
    request: FfmpegRequest,
    options?: FfmpegJobOptions,
  ): FlowJobNode {
    return ffmpeg.child(request, options);
  }

  /**
   * Builds an ffmpeg job that runs whatever `producer` returns: an `FfmpegRequestOrSkip`. For work
   * whose shape is only known once another job has run, e.g. cuts at the timestamps a model
   * picked. `producer` becomes the ffmpeg job's only child.
   *
   * If `producer` fails, the ffmpeg job fails too, with its error, and `options.onFailure` decides
   * what happens to the ffmpeg job's parent. `producer`'s own failure options are replaced so its
   * error reaches the ffmpeg job.
   *
   * @example
   * await flows.addFlow({
   *   idempotencyKey: clipId,
   *   parent: { queueConfig: MY_QUEUE_CONFIG, queueKey: 'publish', data: { clipId } },
   *   children: [
   *     ffmpeg.deferredChild(
   *       { name: 'analyze', queueName: 'analyze-queue', data: { clipId } },
   *       { onFailure: 'run-parent' },
   *     ),
   *   ],
   * });
   */
  public deferredChild(
    producer: FlowJobNode,
    options?: Omit<FfmpegJobOptions, 'children'>,
  ): FlowJobNode {
    const {
      failParentOnFailure: _fail,
      continueParentOnFailure: _continue,
      removeDependencyOnFailure: _remove,
      ...producerOpts
    } = producer.opts ?? {};
    return ffmpeg.child(
      { requestFrom: 'child' },
      {
        ...options,
        children: [
          {
            ...producer,
            opts: { ...producerOpts, ignoreDependencyOnFailure: true },
          },
        ],
      },
    );
  }

  /** Builds the ffmpeg job as a step of `FlowClient.addPipe`. */
  public step(
    request: FfmpegRequest,
    options?: Omit<FfmpegJobOptions, 'children'>,
  ): PipeStep<unknown, FfmpegResult> {
    return ffmpeg.step(request, options);
  }

  /**
   * Builds a step of `FlowClient.addPipe` that runs whatever the step before it returns (see
   * `deferredChild`), so it can't go first.
   */
  public deferredStep(
    options?: Omit<FfmpegJobOptions, 'children'>,
  ): PipeStep<FfmpegRequestOrSkip, FfmpegResult> {
    return {
      build: (producer) => {
        if (!producer) {
          throw new Error(
            'A deferred ffmpeg step needs a step before it to return its request',
          );
        }
        return this.deferredChild(producer, options);
      },
    };
  }

  /**
   * Reads the ffmpeg result from inside the parent's processor. A deferred job whose producer
   * returned a skip has no outputs and `skipped` set.
   *
   * @throws FfmpegFailedError if the job failed (only with `onFailure: 'run-parent'`).
   */
  public async getResult(parentJob: Job): Promise<FfmpegResult> {
    return await ffmpeg.getResult(parentJob);
  }
}
