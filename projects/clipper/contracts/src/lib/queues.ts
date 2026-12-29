import { type Job, type JobsOptions } from 'bullmq';
import { z } from 'zod';

import {
  type QueueConfig,
  type UniverseJobData,
  type UniverseQueue,
} from '@libs/queue';
import { ffmpegRequestOrSkipSchema } from '@platform/ffmpeg-contracts';

/** Redis key prefix for clipper's queues. */
export const CLIPPER_QUEUE_PREFIX = 'clipper-queue';

export const CLIPPER_QUEUE_CONFIG = {
  /**
   * One clip in one run, to send to Gemini. The job ID is the clip job's Convex ID, so adding the
   * same one twice queues it once. Everything else (the clip, the run's options) is read from
   * Convex when the job starts, so a cancelled run's jobs see it.
   *
   * In the pipeline it's a flow job after the ffmpeg job that makes the proxy (its child), and
   * before the `analyzed` job (its parent); see `cutLater`.
   */
  analyze: {
    queueName: 'analyze',
    jobName: 'analyze-clip',
    jobSchema: z.object({
      clipJobId: z.string(),
      runId: z.string(),
      pipeline: z.literal(true).optional(),
      /**
       * In the pipeline, with the cut left to its own flow (queued once the moments are saved and
       * the original is uploaded): returns nothing, and the pipeline's `analyzed` job follows it.
       * Without it, a pipeline job from before the split returns the cut's request.
       */
      cutLater: z.literal(true).optional(),
      /**
       * In the pipeline or an auto detect, when the clip's proxy was uploaded by its recorder (or
       * made earlier) rather than by an ffmpeg child: there's no child to check.
       */
      proxyUploaded: z.literal(true).optional(),
      /**
       * In an auto detect: the proxy is made by its ffmpeg child first, like the pipeline's, but
       * nothing is cut, so it returns nothing.
       */
      detect: z.literal(true).optional(),
    }),
    /** Nothing outside the pipeline. */
    resultsSchema: ffmpegRequestOrSkipSchema.optional(),
  },
  /**
   * The end of the pipeline's analysis flow (proxy, then analyze), which always runs. Moments found
   * go on to the cut flow, now if the original is uploaded or once it is; nothing found, or a
   * failure, ends the clip's time through the pipeline here. Job ID: the clip job's.
   */
  analyzed: {
    queueName: 'analyzed',
    jobName: 'pipeline-analyzed',
    jobSchema: z.object({ clipJobId: z.string() }),
  },
  /**
   * The pipeline's last job, which always runs: saves the cuts (or why there are none) to the clip,
   * so its stage always ends final. Job ID: the clip job's.
   */
  finalize: {
    queueName: 'finalize',
    jobName: 'finalize-clip',
    jobSchema: z.object({ clipJobId: z.string() }),
  },
  /**
   * The last job of an original's cut by hand, after the ffmpeg job that cuts it (its child):
   * checks the cut's files are in S3, saves the cut, then deletes the original. Job ID:
   * `<clipJobId>-edit-<attempt>`.
   */
  finalizeEdit: {
    queueName: 'finalize-edit',
    jobName: 'finalize-edit',
    jobSchema: z.object({
      clipJobId: z.string(),
      attempt: z.number().int().positive(),
    }),
  },
  /**
   * The last job of an auto detect, after analyze (its child), which saves what it found: ends the
   * detect failed if analyze didn't finish it. Job ID: the clip job's.
   */
  finalizeDetect: {
    queueName: 'finalize-detect',
    jobName: 'finalize-detect',
    jobSchema: z.object({ clipJobId: z.string() }),
  },
  /**
   * Has Gemini describe a cut for search, saves it, then queues its embedding. Job ID:
   * `<cutId>-describe-<attempt>`.
   */
  describeCut: {
    queueName: 'describe-cut',
    jobName: 'describe-cut',
    jobSchema: z.object({
      cutId: z.string(),
      attempt: z.number().int().positive(),
    }),
  },
  /**
   * Saves a described cut's vector (from the embeddings worker, its child). Job ID:
   * `<cutId>-embed-<attempt>`.
   */
  storeCutEmbedding: {
    queueName: 'store-cut-embedding',
    jobName: 'store-cut-embedding',
    jobSchema: z.object({
      cutId: z.string(),
      attempt: z.number().int().positive(),
      /** The embedded text's hash, saved with the vector. */
      inputHash: z.string(),
    }),
  },
  /**
   * Saves a kept cut's backup (from backups-worker, its child), or that it failed. Job ID:
   * `<cutId>-backup-<attempt>`.
   */
  recordCutBackup: {
    queueName: 'record-cut-backup',
    jobName: 'record-cut-backup',
    jobSchema: z.object({
      cutId: z.string(),
      attempt: z.number().int().positive(),
    }),
  },
  /**
   * Saves that a deleted cut's backup is gone too (by backups-worker, its child), or that it isn't.
   * Job ID: `<cutId>-backup-<attempt>`.
   */
  recordBackupDelete: {
    queueName: 'record-backup-delete',
    jobName: 'record-backup-delete',
    jobSchema: z.object({
      cutId: z.string(),
      attempt: z.number().int().positive(),
    }),
  },
} satisfies Record<string, QueueConfig>;

export type ClipperQueueConfig = typeof CLIPPER_QUEUE_CONFIG;
export type ClipperQueueKey = keyof ClipperQueueConfig;
export type ClipperJobData<T extends ClipperQueueKey> = UniverseJobData<
  ClipperQueueConfig,
  T
>;
export type ClipperQueue<T extends ClipperQueueKey> = UniverseQueue<
  ClipperQueueConfig,
  T
>;
export type ClipperQueueJob<T extends ClipperQueueKey> = Job<ClipperJobData<T>>;

/** BullMQ priorities: lower runs first. */
export const CLIPPER_PRIORITY = { auto: 1, manual: 10 } as const;

export const CLIPPER_JOB_OPTIONS = {
  // Retries cover Gemini rate limits and outages, S3 and Convex. Invalid answers are retried in the
  // same attempt (see AnalyzeClipProcessor), and errors that can't get better fail right away.
  analyze: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 15_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Postgres, or Redis when it queues the cut.
  analyzed: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Only Postgres can fail it.
  finalize: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Postgres and S3. A failed cut doesn't fail it: it's saved on the clip job.
  finalizeEdit: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Only Postgres can fail it.
  finalizeDetect: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Retries cover Gemini rate limits and outages, S3 and Postgres, as analyze's do.
  describeCut: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 15_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Only Postgres can fail it. A failed embedding doesn't: it's saved on the cut's row.
  storeCutEmbedding: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  // Only Postgres can fail these. A failed backup or delete doesn't: it's saved on the backup's row.
  recordCutBackup: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
  recordBackupDelete: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
  },
} satisfies Record<ClipperQueueKey, JobsOptions>;
