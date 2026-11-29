import { Job } from 'bullmq';

import {
  UniverseJobData,
  UniverseJobResult,
  UniverseQueue,
  type QueueConfig,
} from '@libs/queue';

import { backupRequestSchema, backupResultSchema } from './job';

export const BACKUPS_QUEUE_PREFIX = 'backups-worker-queue';

export const BACKUPS_QUEUE_CONFIG = {
  backup: {
    queueName: 'backup-queue',
    jobName: 'backup-object',
    jobSchema: backupRequestSchema,
    resultsSchema: backupResultSchema,
  },
} satisfies Record<string, QueueConfig>;

export type BackupsQueueConfig = typeof BACKUPS_QUEUE_CONFIG;
export type BackupsQueueKey = keyof BackupsQueueConfig;
export type BackupsJobData<T extends BackupsQueueKey> = UniverseJobData<
  BackupsQueueConfig,
  T
>;
export type BackupsQueue<T extends BackupsQueueKey> = UniverseQueue<
  BackupsQueueConfig,
  T
>;
export type BackupsJob<T extends BackupsQueueKey> = Job<BackupsJobData<T>>;
export type BackupsJobResult<T extends BackupsQueueKey> = UniverseJobResult<
  BackupsQueueConfig,
  T
>;
