import { sql } from 'drizzle-orm';
import {
  bigserial,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const queuePgSchema = pgSchema('queue');

/**
 * BullMQ jobs that failed for good: out of attempts, or failed with an `UnrecoverableError`. BullMQ
 * deletes failed jobs after a while (`removeOnFail`), so this table is where they're kept to look
 * at and replay. Written by `@libs/nest-dead-letter`, for any queue whose worker opts in.
 */
export const deadLetterJobs = queuePgSchema.table(
  'dead_letter_jobs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** The Bull prefix of the queue the job was in, e.g. `backups-worker-queue`. */
    queuePrefix: text('queue_prefix').notNull(),
    queueName: text('queue_name').notNull(),
    jobName: text('job_name').notNull(),
    jobId: text('job_id').notNull(),
    /**
     * The job's flow parent, `<prefix>:<queueName>:<jobId>`, if it had one. A replay can't
     * reattach to a parent that's already run, so a job with one is retried through its parent's
     * app instead.
     */
    parentKey: text('parent_key'),
    data: jsonb('data').notNull(),
    /** As the job was added, so a replay can add it again the same way. */
    opts: jsonb('opts').notNull(),
    failedReason: text('failed_reason').notNull(),
    stacktrace: text('stacktrace')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    attemptsMade: integer('attempts_made').notNull(),
    /** The service that wrote the row. */
    source: text('source').notNull(),
    failedAt: timestamp('failed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Set once it's been replayed or dismissed. */
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** What resolved it, e.g. `replayed as <jobId>` or `dismissed`. */
    resolution: text('resolution'),
  },
  (table) => [
    index('dead_letter_jobs_unresolved_idx')
      .on(table.queuePrefix, table.queueName, table.failedAt)
      .where(sql`${table.resolvedAt} is null`),
  ],
);

export type DeadLetterJob = typeof deadLetterJobs.$inferSelect;
export type NewDeadLetterJob = typeof deadLetterJobs.$inferInsert;
