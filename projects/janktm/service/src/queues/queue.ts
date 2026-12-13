import { type Job, type JobsOptions } from 'bullmq';
import { z } from 'zod';

import {
  DEFAULT_QUEUE_CONFIG,
  type QueueConfig,
  type UniverseJobData,
  type UniverseJobResult,
} from '@libs/queue';
import {
  derivativeKindSchema,
  reprocessSelectorSchema,
  retryBackupsSelectorSchema,
} from '@projects/janktm-contracts';

export const JANKTM_QUEUE_PREFIX = 'janktm-service-queue';

const s3LocationSchema = z.object({ bucket: z.string(), key: z.string() });

export const JANKTM_QUEUE_CONFIG = {
  /** Gives the selected items new jobs and queues them. */
  reprocess: {
    queueName: 'album-reprocess',
    jobName: 'reprocess',
    jobSchema: z.object({
      selector: reprocessSelectorSchema,
      derivatives: z.array(derivativeKindSchema).min(1).optional(),
    }),
    resultsSchema: z.object({ queued: z.number() }),
  },
  /**
   * The parent of an item's ffmpeg job: saves what it made. Its ID is the item's job token, so
   * queueing the same job twice is a no-op.
   */
  complete: {
    queueName: 'album-complete',
    jobName: 'complete-item',
    jobSchema: z.object({
      itemId: z.string(),
      token: z.string(),
      /** Where each derivative the ffmpeg job makes goes, by its output name. */
      outputs: z.partialRecord(derivativeKindSchema, s3LocationSchema),
    }),
  },
  /**
   * Moves an upload from the incoming bucket into the originals bucket, makes it an item, and
   * queues its processing. Its ID is `upload-<uploadId>`, so queueing an upload again is a no-op
   * while its job is around. It reads the upload fresh, so a stale job does nothing.
   */
  promote: {
    queueName: 'album-promote-upload',
    jobName: 'promote-upload',
    jobSchema: z.object({ uploadId: z.string() }),
  },
  /**
   * The parent of an item's backup job (on backups-worker): saves where the copy went, or that it
   * failed.
   */
  recordBackup: {
    queueName: 'album-record-backup',
    jobName: 'record-backup',
    jobSchema: z.object({ itemId: z.string() }),
  },
  /** Queues the selected items' backups again: failed ones, or any by ID. */
  retryBackups: {
    queueName: 'album-retry-backups',
    jobName: 'retry-backups',
    jobSchema: z.object({ selector: retryBackupsSelectorSchema }),
    resultsSchema: z.object({ queued: z.number() }),
  },
} satisfies Record<string, QueueConfig>;

export type JanktmQueueConfig = typeof JANKTM_QUEUE_CONFIG;
export type JanktmQueueKey = keyof JanktmQueueConfig;
export type JanktmJobData<T extends JanktmQueueKey> = UniverseJobData<
  JanktmQueueConfig,
  T
>;
export type JanktmJob<T extends JanktmQueueKey> = Job<
  JanktmJobData<T>,
  UniverseJobResult<JanktmQueueConfig, T>
>;

export const JANKTM_JOB_OPTIONS: Record<JanktmQueueKey, JobsOptions> = {
  reprocess: {
    ...DEFAULT_QUEUE_CONFIG,
    removeOnComplete: { age: 7 * 24 * 60 * 60, count: 100 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 100 },
  },
  complete: DEFAULT_QUEUE_CONFIG,
  // Postgres or S3 being down; a file that isn't what was signed for fails at once.
  promote: {
    ...DEFAULT_QUEUE_CONFIG,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30_000 },
  },
  recordBackup: DEFAULT_QUEUE_CONFIG,
  retryBackups: {
    ...DEFAULT_QUEUE_CONFIG,
    removeOnComplete: { age: 7 * 24 * 60 * 60, count: 100 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 100 },
  },
};
