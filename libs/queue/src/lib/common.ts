import { FlowJob, Job, JobsOptions, Queue } from 'bullmq';
import { z } from 'zod';

export const ONE_MINUTE_MS = 60 * 1000;
export const FINISHED_JOB_TTL_SECONDS = 60 * 60;
export const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

export const DEFAULT_QUEUE_CONFIG: JobsOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: ONE_MINUTE_MS,
  },
  removeOnComplete: {
    age: FINISHED_JOB_TTL_SECONDS,
    count: 1000,
  },
  removeOnFail: {
    age: FINISHED_JOB_TTL_SECONDS,
    count: 1000,
  },
};

export type QueueConfig = {
  queueName: string;
  jobName: string;
  jobSchema: z.ZodType;
  resultsSchema?: z.ZodType;
};

export type QueueConfigMap = Record<string, QueueConfig>;

export type UniverseJobData<
  C extends QueueConfigMap,
  T extends keyof C,
> = z.infer<C[T]['jobSchema']>;

export type UniverseJobResult<
  C extends QueueConfigMap,
  T extends keyof C,
> = C[T] extends { resultsSchema: infer S extends z.ZodType }
  ? z.infer<S>
  : unknown;

export type UniverseQueue<C extends QueueConfigMap, T extends keyof C> = Queue<
  UniverseJobData<C, T>,
  UniverseJobResult<C, T>,
  C[T]['jobName']
>;

export type UniverseJob<C extends QueueConfigMap, T extends keyof C> = Job<
  UniverseJobData<C, T>,
  UniverseJobResult<C, T>,
  C[T]['jobName']
>;

/** The app's own job that runs once its children finish, typed by its queue config. */
export type FlowParentJob<C extends QueueConfigMap, K extends keyof C> = {
  queueConfig: C;
  queueKey: K;
  data: UniverseJobData<C, K>;
  /**
   * The queue's registered `defaultJobOptions` don't apply to jobs added through a flow, so pass
   * them here. Set the parent's ID with `addFlow`'s `idempotencyKey`.
   */
  opts?: Omit<NonNullable<FlowJob['opts']>, 'jobId'>;
  /** Defaults to the app's own Bull prefix (from `BullRootModule`). */
  prefix?: string;
};
