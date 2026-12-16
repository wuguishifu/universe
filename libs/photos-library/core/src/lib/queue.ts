import { type Job, type JobsOptions } from 'bullmq';
import { z } from 'zod';

import {
  derivativeKindSchema,
  reprocessSelectorSchema,
  retryBackupsSelectorSchema,
} from '@libs/photos-library-contracts';
import {
  DEFAULT_QUEUE_CONFIG,
  type QueueConfig,
  type UniverseJobData,
  type UniverseJobResult,
} from '@libs/queue';

const s3LocationSchema = z.object({ bucket: z.string(), key: z.string() });

/**
 * A library's own queues. Every library has the same names, so each service sets its own BullMQ
 * prefix (`BullRootModule`'s `prefix`), which keeps their jobs apart in the shared Redis. Renaming
 * one strands the jobs waiting in it.
 */
export const PHOTOS_LIBRARY_QUEUE_CONFIG = {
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
  /**
   * Deletes an object in `pending_deletes` from S3, slowly (see `DeleteObjectProcessor`). Its ID is
   * made from the object, so queueing one again is a no-op while its job is around.
   */
  deleteObject: {
    queueName: 'album-delete-object',
    jobName: 'delete-object',
    jobSchema: s3LocationSchema,
  },
} satisfies Record<string, QueueConfig>;

export type PhotosLibraryQueueConfig = typeof PHOTOS_LIBRARY_QUEUE_CONFIG;
export type PhotosLibraryQueueKey = keyof PhotosLibraryQueueConfig;
export type PhotosLibraryJobData<T extends PhotosLibraryQueueKey> =
  UniverseJobData<PhotosLibraryQueueConfig, T>;
export type PhotosLibraryJob<T extends PhotosLibraryQueueKey> = Job<
  PhotosLibraryJobData<T>,
  UniverseJobResult<PhotosLibraryQueueConfig, T>
>;

export const PHOTOS_LIBRARY_JOB_OPTIONS: Record<
  PhotosLibraryQueueKey,
  JobsOptions
> = {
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
  // Never kept: a finished job would make queueing its object again a no-op, and one that fails is
  // still in `pending_deletes`, for upkeep to queue again.
  deleteObject: {
    ...DEFAULT_QUEUE_CONFIG,
    removeOnComplete: true,
    removeOnFail: true,
  },
};
