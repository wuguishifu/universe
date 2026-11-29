import { type Job, type JobsOptions } from 'bullmq';
import { z } from 'zod';

import {
  DEFAULT_QUEUE_CONFIG,
  type QueueConfig,
  type UniverseJobData,
  type UniverseJobResult,
} from '@libs/queue';

export const JANKTM_QUEUE_PREFIX = 'janktm-service-queue';

export const DERIVATIVE_KINDS = [
  'thumb',
  'display',
  'hover',
  'preview',
] as const;
export const derivativeKindSchema = z.enum(DERIVATIVE_KINDS);
export type DerivativeKind = z.infer<typeof derivativeKindSchema>;

const s3LocationSchema = z.object({ bucket: z.string(), key: z.string() });

export const reprocessSelectorSchema = z.union([
  z.object({ itemIds: z.array(z.string().min(1)).min(1).max(500) }),
  z
    .object({
      album: z.string().min(1).optional(),
      kind: z.enum(['photo', 'video']).optional(),
      all: z.literal(true).optional(),
    })
    .refine((s) => s.album || s.kind || s.all, {
      message: 'Select items by itemIds, album, kind, or all: true',
    }),
]);

export const retryBackupsSelectorSchema = z.union([
  z.object({ itemIds: z.array(z.string().min(1)).min(1).max(500) }),
  z.object({ failed: z.literal(true) }),
  z.object({ stuck: z.literal(true) }),
]);

/** An upload that's all up, as Convex's `album.uploads.toPromote` has it. */
export const uploadToPromoteSchema = z.object({
  uploadId: z.string(),
  albumId: z.string(),
  albumName: z.string(),
  fileName: z.string(),
  kind: z.enum(['photo', 'video']),
  contentType: z.string(),
  sizeBytes: z.number(),
  lastModified: z.number().nullable(),
  incoming: s3LocationSchema,
});
export type UploadToPromote = z.infer<typeof uploadToPromoteSchema>;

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
   * The parent of an item's ffmpeg job: saves what it made to Convex. Its ID is the item's job
   * token, so queueing the same job twice is a no-op.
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
   * queues its processing. Its ID is `upload-<uploadId>`, so seeing an upload again is a no-op.
   */
  promote: {
    queueName: 'album-promote-upload',
    jobName: 'promote-upload',
    jobSchema: uploadToPromoteSchema,
  },
  /**
   * The parent of an item's backup job (on backups-worker): saves where the copy went, or that it
   * failed, to Convex.
   */
  recordBackup: {
    queueName: 'album-record-backup',
    jobName: 'record-backup',
    jobSchema: z.object({ itemId: z.string() }),
  },
  /**
   * Does a task the app left in Convex's `albumTasks` (queue a kept duplicate, delete a removed
   * one), read fresh from Convex. Its ID is `task-<taskId>`, so seeing a task again is a no-op.
   */
  task: {
    queueName: 'album-task',
    jobName: 'album-task',
    jobSchema: z.object({ taskId: z.string() }),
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
  // Convex or S3 being down; a file that isn't what was signed for fails at once.
  promote: {
    ...DEFAULT_QUEUE_CONFIG,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30_000 },
  },
  recordBackup: DEFAULT_QUEUE_CONFIG,
  // A job that runs out of attempts (say, Convex or Garage was down) goes at once, so TaskWatcher's
  // resync can add it again: kept, its ID would make that a no-op, and its task would sit in
  // `pending` forever. A task that can never work is failed in Convex instead (TaskProcessor).
  task: {
    ...DEFAULT_QUEUE_CONFIG,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnFail: true,
  },
  retryBackups: {
    ...DEFAULT_QUEUE_CONFIG,
    removeOnComplete: { age: 7 * 24 * 60 * 60, count: 100 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 100 },
  },
};
