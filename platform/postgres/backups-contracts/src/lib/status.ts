import { z } from 'zod';

import { backupManifestSchema, backupTriggerSchema } from './manifest';

export const errorSchema = z.object({ message: z.string() });

export const scheduleStatusSchema = z.object({
  name: z.string(),
  cron: z.string(),
  timezone: z.string(),
  prefix: z.string(),
  /** Alert when the latest backup is older than this. Null if the schedule has no alert. */
  alertAfterMs: z.number().nullable(),
  nextRunAt: z.iso.datetime().nullable(),
  latestBackupAt: z.iso.datetime().nullable(),
  backupCount: z.number(),
  bytes: z.number(),
  /** Older than `alertAfterMs`, or none yet that long after the service started. */
  stale: z.boolean(),
});
export type ScheduleStatus = z.infer<typeof scheduleStatusSchema>;

export const prefixUsageSchema = z.object({
  prefix: z.string(),
  bytes: z.number(),
  objects: z.number(),
});

export const overviewSchema = z.object({
  database: z.string(),
  bucket: z.string(),
  storage: z.object({
    /** Everything in the bucket, including objects this service didn't write. */
    totalBytes: z.number(),
    objectCount: z.number(),
    /** The configured warning threshold, or null if there isn't one. */
    warnAtBytes: z.number().nullable(),
    /** One per schedule prefix. */
    prefixes: z.array(prefixUsageSchema),
    /** Objects under none of the schedules' prefixes. */
    other: prefixUsageSchema.omit({ prefix: true }),
  }),
  schedules: z.array(scheduleStatusSchema),
  version: z.string(),
});
export type Overview = z.infer<typeof overviewSchema>;

export const storedBackupSchema = z.object({
  /** The dump's key. */
  key: z.string(),
  schedule: z.string().nullable(),
  sizeBytes: z.number(),
  createdAt: z.iso.datetime(),
  /** Null while a dump is still being written, or if it was never finished. */
  manifest: backupManifestSchema.nullable(),
});
export type StoredBackup = z.infer<typeof storedBackupSchema>;

export const RUN_STATES = [
  'waiting',
  'active',
  'retrying',
  'completed',
  'failed',
] as const;

export const runSchema = z.object({
  id: z.string(),
  schedule: z.string(),
  trigger: backupTriggerSchema,
  state: z.enum(RUN_STATES),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  attemptsMade: z.number(),
  error: z.string().nullable(),
  dumpKey: z.string().nullable(),
  sizeBytes: z.number().nullable(),
});
export type Run = z.infer<typeof runSchema>;

export const TABLE_STATUSES = ['data', 'excluded', 'unclassified'] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];

export const tablesReportSchema = z.object({
  tables: z.array(
    z.object({
      name: z.string(),
      status: z.enum(TABLE_STATUSES),
      estimatedRows: z.number().nullable(),
      sizeBytes: z.number(),
    }),
  ),
  /** Foreign keys a restore would fail on, and patterns that match no table. */
  problems: z.array(z.string()),
});
export type TablesReport = z.infer<typeof tablesReportSchema>;
