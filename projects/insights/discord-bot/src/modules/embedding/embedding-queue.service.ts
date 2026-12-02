import { Injectable } from '@nestjs/common';

import { createHash } from 'node:crypto';

import { FlowClient, type FlowSpec } from '@libs/queue';
import {
  EmbeddingsClient,
  MAX_EMBEDDING_INPUTS,
} from '@platform/embeddings-client-nest';
import { type StoredMessage } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import {
  INSIGHTS_JOB_OPTIONS,
  INSIGHTS_QUEUE_CONFIG,
  type InsightsQueueConfig,
} from '../../queues/queue-config';

import {
  EmbeddingStoreService,
  type PendingMessage,
} from './embedding-store.service';

export type EmbeddingTrigger = 'live' | 'sweep';

/**
 * Queues messages on the embeddings worker in batches, each as a flow whose parent
 * (StoreEmbeddingsProcessor) stores the vectors.
 */
@Injectable()
export class EmbeddingQueueService {
  constructor(
    private readonly embeddings: EmbeddingsClient,
    private readonly flows: FlowClient,
    private readonly store: EmbeddingStoreService,
    private readonly environmentService: EnvironmentService,
  ) {}

  /** Queues the just-stored messages that need it (an edit that left the text alone doesn't). */
  async enqueueIfStale(
    stored: StoredMessage[],
    trigger: EmbeddingTrigger,
  ): Promise<number> {
    const ids = stored
      .filter((message) => message.embedText !== null)
      .map((message) => message.id);
    const pending = await this.store.findPending({ ids, limit: ids.length });
    return this.enqueue(pending, trigger);
  }

  /** Returns how many batches it queued. */
  async enqueue(
    pending: PendingMessage[],
    trigger: EmbeddingTrigger,
  ): Promise<number> {
    if (pending.length === 0) return 0;
    const batches: PendingMessage[][] = [];
    for (let i = 0; i < pending.length; i += MAX_EMBEDDING_INPUTS) {
      batches.push(pending.slice(i, i + MAX_EMBEDDING_INPUTS));
    }

    // Marked first: if adding the flows fails, the lease runs out and the sweep tries again.
    await this.store.markQueued(pending.map((message) => message.id));
    const queuedAt = Date.now();
    await this.flows.addFlows(
      batches.map(
        (batch): FlowSpec<InsightsQueueConfig, 'storeEmbeddings'> => ({
          idempotencyKey: this.jobId(batch, queuedAt),
          parent: {
            queueConfig: INSIGHTS_QUEUE_CONFIG,
            queueKey: 'storeEmbeddings',
            data: {
              trigger,
              items: batch.map((message) => ({
                messageId: message.id,
                inputHash: message.embedTextHash,
              })),
              queuedAt,
            },
            opts: INSIGHTS_JOB_OPTIONS.storeEmbeddings,
          },
          children: [
            this.embeddings.child(
              { inputs: batch.map((message) => message.embedText) },
              // The parent records the failure, so the sweep stops retrying that text.
              { onFailure: 'run-parent' },
            ),
          ],
        }),
      ),
    );
    return batches.length;
  }

  /**
   * Unique to each enqueue. The embed_queued_at lease is what stops a batch being queued twice; a
   * key from the texts alone would match a finished or failed job BullMQ still keeps, and adding
   * the flow again would then silently do nothing (a retry after a failure, or an edit back to
   * earlier text).
   */
  private jobId(batch: PendingMessage[], queuedAt: number): string {
    const hash = createHash('sha256').update(
      this.environmentService.environment.embeddingModel,
    );
    for (const message of batch) {
      hash.update(`\n${message.id}=${message.embedTextHash}`);
    }
    return `embed-${hash.digest('hex').slice(0, 32)}-${queuedAt}`;
  }
}
