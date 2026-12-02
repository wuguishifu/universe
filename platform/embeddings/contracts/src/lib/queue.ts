import { Job } from 'bullmq';

import {
  UniverseJobData,
  UniverseJobResult,
  UniverseQueue,
  type QueueConfig,
} from '@libs/queue';

import { EMBED_JOB_NAME, EMBEDDINGS_QUEUE_NAME } from './constants';
import { embeddingRequestSchema, embeddingResultSchema } from './embedding';

export const EMBEDDINGS_QUEUE_CONFIG = {
  embed: {
    queueName: EMBEDDINGS_QUEUE_NAME,
    jobName: EMBED_JOB_NAME,
    jobSchema: embeddingRequestSchema,
    resultsSchema: embeddingResultSchema,
  },
} satisfies Record<string, QueueConfig>;

export type EmbeddingsQueueConfig = typeof EMBEDDINGS_QUEUE_CONFIG;
export type EmbeddingsQueueKey = keyof EmbeddingsQueueConfig;
export type EmbeddingsJobData<T extends EmbeddingsQueueKey> = UniverseJobData<
  EmbeddingsQueueConfig,
  T
>;
export type EmbeddingsQueue<T extends EmbeddingsQueueKey> = UniverseQueue<
  EmbeddingsQueueConfig,
  T
>;
export type EmbeddingsJob<T extends EmbeddingsQueueKey> = Job<
  EmbeddingsJobData<T>
>;
export type EmbeddingsJobResult<T extends EmbeddingsQueueKey> =
  UniverseJobResult<EmbeddingsQueueConfig, T>;
