import { Job } from 'bullmq';
import { z } from 'zod';

import {
  UniverseJobData,
  UniverseJobResult,
  UniverseQueue,
  type QueueConfig,
} from '@libs/queue';

import { backupManifestSchema, backupTriggerSchema } from './manifest';

export const POSTGRES_BACKUPS_QUEUE_PREFIX = 'postgres-backups-queue';

export const backupJobSchema = z.object({
  /** A schedule in the service's config; the backup goes under its prefix. */
  schedule: z.string().min(1),
  trigger: backupTriggerSchema,
});
export type BackupJobData = z.infer<typeof backupJobSchema>;

export const POSTGRES_BACKUPS_QUEUE_CONFIG = {
  /** Dumps the database into the backup bucket. Answers with the backup's manifest. */
  backup: {
    queueName: 'postgres-backup-queue',
    jobName: 'backup-database',
    jobSchema: backupJobSchema,
    resultsSchema: backupManifestSchema,
  },
  /** Checks the bucket's size, each schedule's latest backup and the tables, and alerts. */
  check: {
    queueName: 'postgres-backup-check-queue',
    jobName: 'check-backups',
    jobSchema: z.object({}),
  },
} satisfies Record<string, QueueConfig>;

export type PostgresBackupsQueueConfig = typeof POSTGRES_BACKUPS_QUEUE_CONFIG;
export type PostgresBackupsQueueKey = keyof PostgresBackupsQueueConfig;
export type PostgresBackupsJobData<T extends PostgresBackupsQueueKey> =
  UniverseJobData<PostgresBackupsQueueConfig, T>;
export type PostgresBackupsQueue<T extends PostgresBackupsQueueKey> =
  UniverseQueue<PostgresBackupsQueueConfig, T>;
export type PostgresBackupsJob<T extends PostgresBackupsQueueKey> = Job<
  PostgresBackupsJobData<T>
>;
export type PostgresBackupsJobResult<T extends PostgresBackupsQueueKey> =
  UniverseJobResult<PostgresBackupsQueueConfig, T>;
