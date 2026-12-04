import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  EmbeddingFailedError,
  EmbeddingsClient,
  isEmbeddingFailure,
} from '@platform/embeddings-client-nest';
import { INSIGHTS_EMBEDDING_DIMENSIONS } from '@projects/insights-db-schema';
import { errorMessage } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import {
  INSIGHTS_QUEUE_CONFIG,
  type InsightsQueueJob,
} from '../../queues/queue-config';

import {
  type EmbeddedItem,
  EmbeddingStoreService,
} from './embedding-store.service';
import { WindowEmbeddingStoreService } from './window-embedding-store.service';

/** Stores a batch's vectors once the embeddings worker has made them. */
@Processor(INSIGHTS_QUEUE_CONFIG.storeEmbeddings.queueName, { concurrency: 2 })
export class StoreEmbeddingsProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreEmbeddingsProcessor.name);

  constructor(
    private readonly embeddings: EmbeddingsClient,
    private readonly messageStore: EmbeddingStoreService,
    private readonly windowStore: WindowEmbeddingStoreService,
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
    const store = kind === 'window' ? this.windowStore : this.messageStore;
    const expectedModel = this.environmentService.environment.embeddingModel;

    let result;
    try {
      result = await this.embeddings.getResult(job);
    } catch (error) {
      if (!(error instanceof EmbeddingFailedError)) throw error;
      await store.markFailed(items, error.message);
      this.logger.warn(
        `Embedding ${items.length} ${kind}s failed: ${error.message}`,
      );
      this.trackingService.trackEvent({
        name: 'embedding_batch-failed',
        properties: { kind, trigger, size: items.length },
        extra: {
          error: error.message,
          ids: items.map((item) => item.id),
        },
      });
      return;
    }

    // Left queued rather than failed: once the worker or EMBEDDING_MODEL is fixed, the lease runs
    // out and the sweep queues them again.
    if (
      result.model !== expectedModel ||
      result.dimensions !== INSIGHTS_EMBEDDING_DIMENSIONS
    ) {
      this.logger.error(
        `The embeddings worker returned ${result.model} (${result.dimensions} dimensions), expected ${expectedModel} (${INSIGHTS_EMBEDDING_DIMENSIONS}); not storing ${items.length} vectors`,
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

    // Only image inputs can fail on their own, so a text batch never has any; recorded like a
    // failed batch if one does, so the sweep doesn't retry that text forever.
    const failed = result.embeddings.flatMap((embedding, i) => {
      const item = items[i];
      return item && isEmbeddingFailure(embedding)
        ? [{ item, message: embedding.error.message }]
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
}
