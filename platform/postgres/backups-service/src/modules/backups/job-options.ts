import { type JobsOptions } from 'bullmq';

import { ONE_MINUTE_MS } from '@libs/queue';

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Jobs added by a job scheduler don't get the queue's default options, so every backup job is
 * added with these. Finished jobs are kept for two weeks: they're the page's run history.
 */
export const BACKUP_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: ONE_MINUTE_MS },
  removeOnComplete: { age: 14 * DAY_SECONDS, count: 1000 },
  removeOnFail: { age: 14 * DAY_SECONDS, count: 1000 },
} satisfies JobsOptions;

/** A failed check isn't retried: the next one is never more than `CHECK_INTERVAL_MS` away. */
export const CHECK_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: { count: 50 },
  removeOnFail: { age: 7 * DAY_SECONDS, count: 100 },
} satisfies JobsOptions;

export const CHECK_INTERVAL_MS = 15 * ONE_MINUTE_MS;
