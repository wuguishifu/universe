import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  EmbeddingFailedError,
  EmbeddingsClient,
  isEmbeddingFailure,
} from '@platform/embeddings-client-nest';
import {
  INSIGHTS_EMBEDDING_DIMENSIONS,
  INSIGHTS_IMAGE_EMBEDDING_DIMENSIONS,
} from '@projects/insights-db-schema';
import { errorMessage } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import {
  type EmbeddingKind,
  INSIGHTS_QUEUE_CONFIG,
  type InsightsQueueJob,
} from '../../queues/queue-config';

import { roleOf } from './embedding-queue.service';
import {
  type EmbeddedItem,
  EmbeddingStoreService,
} from './embedding-store.service';
import { ImageEmbeddingStoreService } from './image-embedding-store.service';
import { WindowEmbeddingStoreService } from './window-embedding-store.service';

type Item = { id: number; inputHash: string };

/** What each kind's store does with a batch's outcome. */
type KindStore = {
  write(embedded: EmbeddedItem[]): Promise<number[]>;
  markFailed(items: Item[], error: string): Promise<void>;
  release(items: Item[]): Promise<void>;
};

/**
 * BullMQ fails a job whose worker stopped renewing its lock (a restart mid-job) without retrying
 * it. That says nothing about the inputs, so the batch is queued again rather than recorded.
 */
function isTransientFailure(message: string): boolean {
  return /stalled more than allowable limit/i.test(message);
}

/** Stores a batch's vectors once the embeddings worker has made them. */
@Processor(INSIGHTS_QUEUE_CONFIG.storeEmbeddings.queueName, { concurrency: 2 })
export class StoreEmbeddingsProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreEmbeddingsProcessor.name);

  constructor(
    private readonly embeddings: EmbeddingsClient,
    private readonly messageStore: EmbeddingStoreService,
    private readonly windowStore: WindowEmbeddingStoreService,
    private readonly imageStore: ImageEmbeddingStoreService,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  @OnWorkerEvent('failed')
  onFailed(job: InsightsQueueJob<'storeEmbeddings'> | undefined, error: Error) {
    this.logger.error(
      `Storing embeddings (job ${job?.id}, attempt ${job?.attemptsMade}) failed: ${errorMessage(error)}`,
    );
  }

  override async process(
    job: InsightsQueueJob<'storeEmbeddings'>,
  ): Promise<void> {
    // Parsed again so batches queued before windows existed read as message batches.
    const { kind, trigger, items, queuedAt } =
      INSIGHTS_QUEUE_CONFIG.storeEmbeddings.jobSchema.parse(job.data);
    const store = this.storeFor(kind);
    const { model: expectedModel, dimensions: expectedDimensions } =
      this.expected(kind);

    let result;
    try {
      result = await this.embeddings.getResult(job, { role: roleOf(kind) });
    } catch (error) {
      if (!(error instanceof EmbeddingFailedError)) throw error;
      const transient = isTransientFailure(error.message);
      await (transient
        ? store.release(items)
        : store.markFailed(items, error.message));
      this.logger.warn(
        `Embedding ${items.length} ${kind}s failed${transient ? ' (queued again)' : ''}: ${error.message}`,
      );
      this.trackingService.trackEvent({
        name: 'embedding_batch-failed',
        properties: { kind, trigger, size: items.length, transient },
        extra: {
          error: error.message,
          ids: items.map((item) => item.id),
        },
      });
      return;
    }

    // Left queued rather than failed: once the worker or the model setting is fixed, the lease
    // runs out and the sweep queues them again.
    if (
      result.model !== expectedModel ||
      result.dimensions !== expectedDimensions
    ) {
      this.logger.error(
        `The embeddings worker returned ${result.model} (${result.dimensions} dimensions) for ${kind}s, expected ${expectedModel} (${expectedDimensions}); not storing ${items.length} vectors`,
      );
      this.trackingService.trackEvent({
        name: 'embedding_model-mismatch',
        properties: {
          kind,
          expected: expectedModel,
          actual: result.model,
          dimensions: result.dimensions,
        },
      });
      return;
    }
    if (result.embeddings.length !== items.length) {
      throw new Error(
        `Expected ${items.length} vectors, got ${result.embeddings.length}`,
      );
    }

    // An input that failed on its own (an image that's missing or won't decode) won't work on a
    // retry; recorded so the sweep stops queueing it until it changes.
    const failed = result.embeddings.flatMap((embedding, i) => {
      const item = items[i];
      return item && isEmbeddingFailure(embedding)
        ? [
            {
              item,
              message: `${embedding.error.code}: ${embedding.error.message}`,
            },
          ]
        : [];
    });
    for (const { item, message } of failed) {
      await store.markFailed([item], message);
    }
    const embedded = result.embeddings.flatMap(
      (embedding, i): EmbeddedItem[] => {
        const item = items[i];
        return item && !isEmbeddingFailure(embedding)
          ? [
              {
                ...item,
                vector: embedding.vector,
                tokens: embedding.tokens,
                truncated: embedding.truncated,
              },
            ]
          : [];
      },
    );
    const written = await store.write(embedded);
    this.trackingService.trackEvent({
      name: 'embedding_batch-finished',
      properties: { kind, trigger, size: items.length },
      extra: {
        written: written.length,
        // From queueing the batch to its vectors being stored.
        endToEndMs: Date.now() - queuedAt,
        truncatedCount: result.embeddings.filter(
          (e) => !isEmbeddingFailure(e) && e.truncated,
        ).length,
        failedCount: failed.length,
        ...result.analytics,
      },
    });
  }

  private storeFor(kind: EmbeddingKind): KindStore {
    switch (kind) {
      case 'message':
        return this.messageStore;
      case 'window':
        return this.windowStore;
      case 'image':
        return this.imageStore;
    }
  }

  private expected(kind: EmbeddingKind) {
    const { embeddingModel, imageEmbeddingModel } =
      this.environmentService.environment;
    return kind === 'image'
      ? {
          model: imageEmbeddingModel,
          dimensions: INSIGHTS_IMAGE_EMBEDDING_DIMENSIONS,
        }
      : { model: embeddingModel, dimensions: INSIGHTS_EMBEDDING_DIMENSIONS };
  }
}
