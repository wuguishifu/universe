// Only type imports, so the spec can run this file on Node's type stripping.
import type { Job } from 'bullmq';

/** What `isFinalFailure` reads off a job; any BullMQ `Job` is one. */
export type FailedJobHandle = Pick<Job, 'attemptsMade' | 'opts'>;

/**
 * Whether a `failed` worker event is the job's last: it's out of attempts, or it failed with an
 * `UnrecoverableError` (which BullMQ never retries). BullMQ emits `failed` for every attempt, so
 * the ones it will retry are left alone.
 *
 * By name rather than `instanceof`, so an `UnrecoverableError` from another copy of BullMQ counts.
 */
export function isFinalFailure(job: FailedJobHandle, error: Error): boolean {
  if (error.name === 'UnrecoverableError') return true;
  return job.attemptsMade >= (job.opts.attempts ?? 1);
}

/** Job options that make sense to add a replayed job with; the rest are BullMQ's or the flow's. */
const REPLAYABLE_OPTIONS = [
  'attempts',
  'backoff',
  'priority',
  'removeOnComplete',
  'removeOnFail',
] as const;

/** `opts` without the parts a replay mustn't copy (its ID, its parent, repeat and delay state). */
export function replayableOptions(
  opts: Record<string, unknown>,
): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const name of REPLAYABLE_OPTIONS) {
    if (opts[name] !== undefined) kept[name] = opts[name];
  }
  return kept;
}
