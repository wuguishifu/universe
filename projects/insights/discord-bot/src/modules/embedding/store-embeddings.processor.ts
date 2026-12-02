import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  EmbeddingFailedError,
  EmbeddingsClient,
} from '@platform/embeddings-client-nest';
import { INSIGHTS_EMBEDDING_DIMENSIONS } from '@platform/postgres-db';
import { errorMessage } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import {
  INSIGHTS_QUEUE_CONFIG,
  type InsightsQueueJob,
} from '../../queues/queue-config';

import { EmbeddingStoreService } from './embedding-store.service';

/** Stores a batch's vectors once the embeddings worker has made them. */
@Processor(INSIGHTS_QUEUE_CONFIG.storeEmbeddings.queueName, { concurrency: 2 })
export class StoreEmbeddingsProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreEmbeddingsProcessor.name);

  constructor(
    private readonly embeddings: EmbeddingsClient,
    private readonly store: EmbeddingStoreService,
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
    const { trigger, items, queuedAt } = job.data;
    const expectedModel = this.environmentService.environment.embeddingModel;

    let result;
    try {
      result = await this.embeddings.getResult(job);
    } catch (error) {
      if (!(error instanceof EmbeddingFailedError)) throw error;
      await this.store.markFailed(items, error.message);
      this.logger.warn(
        `Embedding ${items.length} messages failed: ${error.message}`,
      );
      this.trackingService.trackEvent({
        name: 'embedding_batch-failed',
        properties: { trigger, size: items.length },
        extra: {
          error: error.message,
          messageIds: items.map((item) => item.messageId),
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

    const written = await this.store.write(
      result.embeddings.flatMap((embedding, i) => {
        const item = items[i];
        return item
          ? [
              {
                ...item,
                vector: embedding.vector,
                tokens: embedding.tokens,
                truncated: embedding.truncated,
              },
            ]
          : [];
      }),
    );
    this.trackingService.trackEvent({
      name: 'embedding_batch-finished',
      properties: { trigger, size: items.length },
      extra: {
        written: written.length,
        // From queueing the batch to its vectors being stored.
        endToEndMs: Date.now() - queuedAt,
        truncatedCount: result.embeddings.filter((e) => e.truncated).length,
        ...result.analytics,
      },
    });
  }
}
