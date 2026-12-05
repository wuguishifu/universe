import { Injectable } from '@nestjs/common';

import { createHash } from 'node:crypto';

import { FlowClient, type FlowSpec } from '@libs/queue';
import {
  type EmbeddingInput,
  EmbeddingsClient,
  MAX_EMBEDDING_INPUTS,
  textInput,
} from '@platform/embeddings-client-nest';
import { imageMasterKey } from '@projects/insights-discord-scraper';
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
import { type PendingImage } from './image-embedding-store.service';

export type EmbeddingTrigger = 'live' | 'sweep';

/**
 * Most images per batch. The image worker takes about a second an image and can't stop a job to
 * answer a search, so a search waits behind at most this many (well inside embedQuery's 10s).
 */
export const IMAGE_EMBED_BATCH = 4;

/** One thing to embed: its row, the input hash that's stored with its vector, and the input. */
export type EmbeddingQueueItem = {
  id: number;
  inputHash: string;
  input: EmbeddingInput;
};

/** Messages or windows claimed from their stores, as queue items. */
export function textItems(pending: PendingEmbedding[]): EmbeddingQueueItem[] {
  return pending.map((item) => ({
    id: item.id,
    inputHash: item.embedTextHash,
    input: textInput(item.embedText),
  }));
}

/**
 * Queues messages, windows and images on the embeddings workers in batches (each of one kind),
 * each as a flow whose parent (StoreEmbeddingsProcessor) stores the vectors. Images go to the
 * image worker, as their copies' masters in S3.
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
    return this.enqueue(textItems(claimed), trigger, 'message');
  }

  /** Images claimed from ImageEmbeddingStoreService, as queue items. */
  imageItems(pending: PendingImage[]): EmbeddingQueueItem[] {
    const bucket = this.environmentService.environment.imagesBucket;
    return pending.map((image) => ({
      id: image.id,
      inputHash: image.masterSha256,
      input: {
        type: 'image',
        content: { bucket, key: imageMasterKey(image.objectKey) },
      },
    }));
  }

  /**
   * Queues items claimed from their store's `claimPending`. Returns how many batches it queued.
   * If adding the flows fails, the claim's lease runs out and the sweep tries again.
   */
  async enqueue(
    items: EmbeddingQueueItem[],
    trigger: EmbeddingTrigger,
    kind: EmbeddingKind,
  ): Promise<number> {
    if (items.length === 0) return 0;
    const batchSize =
      kind === 'image' ? IMAGE_EMBED_BATCH : MAX_EMBEDDING_INPUTS;
    const batches: EmbeddingQueueItem[][] = [];
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push(items.slice(i, i + batchSize));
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
              items: batch.map(({ id, inputHash }) => ({ id, inputHash })),
              queuedAt,
            },
            opts: INSIGHTS_JOB_OPTIONS.storeEmbeddings,
          },
          children: [
            this.embeddings.child(
              { inputs: batch.map((item) => item.input) },
              // The parent records the failure, so the sweep stops retrying that input.
              { onFailure: 'run-parent', role: roleOf(kind) },
            ),
          ],
        }),
      ),
    );
    return batches.length;
  }

  /**
   * Unique to each enqueue. The claim (claimPending) is what stops a batch being queued twice; a
   * key from the inputs alone would match a finished or failed job BullMQ still keeps, and adding
   * the flow again would then silently do nothing (a retry after a failure, or an edit back to
   * earlier text).
   */
  private jobId(
    kind: EmbeddingKind,
    batch: EmbeddingQueueItem[],
    queuedAt: number,
  ): string {
    const { embeddingModel, imageEmbeddingModel } =
      this.environmentService.environment;
    const hash = createHash('sha256').update(
      kind === 'image' ? imageEmbeddingModel : embeddingModel,
    );
    for (const item of batch) {
      hash.update(`\n${item.id}=${item.inputHash}`);
    }
    return `embed-${kind}-${hash.digest('hex').slice(0, 32)}-${queuedAt}`;
  }
}

/** Which embeddings worker a kind's batches go to. */
export function roleOf(kind: EmbeddingKind) {
  return kind === 'image' ? 'image' : 'text';
}
