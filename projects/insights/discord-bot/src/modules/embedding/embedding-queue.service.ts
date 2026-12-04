import { Injectable } from '@nestjs/common';

import { createHash } from 'node:crypto';

import { FlowClient, type FlowSpec } from '@libs/queue';
import {
  EmbeddingsClient,
  MAX_EMBEDDING_INPUTS,
  textInput,
} from '@platform/embeddings-client-nest';
import { type StoredMessage } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import {
  type EmbeddingKind,
  INSIGHTS_JOB_OPTIONS,
  INSIGHTS_QUEUE_CONFIG,
  type InsightsQueueConfig,
} from '../../queues/queue-config';

import {
  EmbeddingStoreService,
  type PendingEmbedding,
} from './embedding-store.service';

export type EmbeddingTrigger = 'live' | 'sweep';

/**
 * Queues messages and windows on the embeddings worker in batches (each of one kind), each as a
 * flow whose parent (StoreEmbeddingsProcessor) stores the vectors.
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
    const claimed = await this.store.claimPending({ ids, limit: ids.length });
    return this.enqueue(claimed, trigger, 'message');
  }

  /**
   * Queues messages or windows claimed with their store's `claimPending`. Returns how many batches
   * it queued. If adding the flows fails, the claim's lease runs out and the sweep tries again.
   */
  async enqueue(
    pending: PendingEmbedding[],
    trigger: EmbeddingTrigger,
    kind: EmbeddingKind,
  ): Promise<number> {
    if (pending.length === 0) return 0;
    const batches: PendingEmbedding[][] = [];
    for (let i = 0; i < pending.length; i += MAX_EMBEDDING_INPUTS) {
      batches.push(pending.slice(i, i + MAX_EMBEDDING_INPUTS));
    }

    const queuedAt = Date.now();
    await this.flows.addFlows(
      batches.map(
        (batch): FlowSpec<InsightsQueueConfig, 'storeEmbeddings'> => ({
          idempotencyKey: this.jobId(kind, batch, queuedAt),
          parent: {
            queueConfig: INSIGHTS_QUEUE_CONFIG,
            queueKey: 'storeEmbeddings',
            data: {
              kind,
              trigger,
              items: batch.map((item) => ({
                id: item.id,
                inputHash: item.embedTextHash,
              })),
              queuedAt,
            },
            opts: INSIGHTS_JOB_OPTIONS.storeEmbeddings,
          },
          children: [
            this.embeddings.child(
              { inputs: batch.map((item) => textInput(item.embedText)) },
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
   * Unique to each enqueue. The claim (claimPending) is what stops a batch being queued twice; a
   * key from the texts alone would match a finished or failed job BullMQ still keeps, and adding
   * the flow again would then silently do nothing (a retry after a failure, or an edit back to
   * earlier text).
   */
  private jobId(
    kind: EmbeddingKind,
    batch: PendingEmbedding[],
    queuedAt: number,
  ): string {
    const hash = createHash('sha256').update(
      this.environmentService.environment.embeddingModel,
    );
    for (const item of batch) {
      hash.update(`\n${item.id}=${item.embedTextHash}`);
    }
    return `embed-${kind}-${hash.digest('hex').slice(0, 32)}-${queuedAt}`;
  }
}
