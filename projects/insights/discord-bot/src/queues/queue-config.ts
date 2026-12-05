import { type Job, type JobsOptions } from 'bullmq';
import { z } from 'zod';

import { type QueueConfig, type UniverseJobData } from '@libs/queue';

/** Redis key prefix for the bot's own queues. */
export const INSIGHTS_QUEUE_PREFIX = 'insights-discord-bot-queue';

/** What a batch embeds: messages, windows of conversation, or images. */
export const EMBEDDING_KINDS = ['message', 'window', 'image'] as const;
export type EmbeddingKind = (typeof EMBEDDING_KINDS)[number];

const embeddingItem = z.object({
  /** insights.messages.id, insights.windows.id or insights.images.id, by the batch's kind. */
  id: z.number().int(),
  /** The embed_text_hash (an image's master_sha256) that was embedded. */
  inputHash: z.string(),
});
// Batches queued before windows existed name the row `messageId`.
const legacyEmbeddingItem = z
  .object({ messageId: z.number().int(), inputHash: z.string() })
  .transform(({ messageId, inputHash }) => ({ id: messageId, inputHash }));

export const INSIGHTS_QUEUE_CONFIG = {
  /**
   * The parent of an embeddings-worker job (a BullMQ flow): stores the vectors of a batch of
   * messages or windows once they're ready.
   */
  storeEmbeddings: {
    queueName: 'store-embeddings',
    jobName: 'store-embeddings',
    jobSchema: z.object({
      /** Missing on batches queued before windows existed, which are all messages. */
      kind: z.enum(EMBEDDING_KINDS).default('message'),
      /** What queued it: a new or edited message, or the sweep. */
      trigger: z.enum(['live', 'sweep']),
      /** In the same order as the embedding request's inputs. */
      items: z.array(z.union([embeddingItem, legacyEmbeddingItem])),
      /** Epoch ms when it was queued. */
      queuedAt: z.number(),
    }),
  },
} satisfies Record<string, QueueConfig>;

export type InsightsQueueConfig = typeof INSIGHTS_QUEUE_CONFIG;
export type InsightsQueueKey = keyof InsightsQueueConfig;
export type InsightsJobData<T extends InsightsQueueKey> = UniverseJobData<
  InsightsQueueConfig,
  T
>;
export type InsightsQueueJob<T extends InsightsQueueKey> = Job<
  InsightsJobData<T>
>;

/** Flow parents don't get their queue's defaults, so these are passed when adding them too. */
export const INSIGHTS_JOB_OPTIONS = {
  // Retries cover Postgres being briefly unreachable; the vectors stay in Redis meanwhile.
  storeEmbeddings: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 60 * 60, count: 1000 },
    removeOnFail: { age: 24 * 60 * 60, count: 1000 },
  },
} satisfies Record<InsightsQueueKey, JobsOptions>;
