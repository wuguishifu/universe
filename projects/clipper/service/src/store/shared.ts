import { and, count, eq, inArray, max, ne, notInArray, sql } from 'drizzle-orm';

import type {
  ClipJobState,
  PipelineStage,
  RunCounts,
  RunStatus,
} from '@projects/clipper-contracts';
import {
  clipperClipJobAttempts,
  clipperClipJobs,
  clipperClips,
  clipperRuns,
} from '@projects/clipper-db-schema';

import type { ClipJobRow, Db, RunRow, Tx } from './db';

// Helpers the stores share, for use inside a transaction. Rows are locked in one order everywhere
// (run, then clip job, then clip) so two transactions never wait on each other.

/** States a clip job is still going in: a run with any is running. */
export const OPEN_STATES: readonly ClipJobState[] = ['queued', 'processing'];

export const FINAL_STAGES: readonly PipelineStage[] = [
  'ready',
  'nothing_found',
  'failed',
  'cancelled',
];

/**
 * Locks a clip job and its run for the rest of the transaction, run first. `NO KEY UPDATE` still
 * lets other transactions add clip jobs to the run (their foreign key only needs a key share).
 */
export async function lockClipJob(
  tx: Tx,
  clipJobId: string,
): Promise<{ run: RunRow; job: ClipJobRow } | null> {
  const [found] = await tx
    .select({ runId: clipperClipJobs.runId })
    .from(clipperClipJobs)
    .where(eq(clipperClipJobs.id, clipJobId));
  if (!found) return null;
  const run = await lockRun(tx, found.runId);
  const [job] = await tx
    .select()
    .from(clipperClipJobs)
    .where(eq(clipperClipJobs.id, clipJobId))
    .for('no key update');
  return run && job ? { run, job } : null;
}

export async function lockRun(tx: Tx, runId: string): Promise<RunRow | null> {
  const [run] = await tx
    .select()
    .from(clipperRuns)
    .where(eq(clipperRuns.id, runId))
    .for('no key update');
  return run ?? null;
}

/**
 * Moves a locked clip job (lockClipJob) on to `to`. Says whether that finished its run: nothing in
 * it is queued or processing any more, and it wasn't cancelled.
 */
export async function moveClipJob(
  tx: Tx,
  run: RunRow,
  job: ClipJobRow,
  to: ClipJobState,
  patch: Partial<
    Pick<
      ClipJobRow,
      'outcome' | 'notFoundReason' | 'error' | 'startedAt' | 'finishedAt'
    >
  > = {},
): Promise<{ runFinished: boolean }> {
  await tx
    .update(clipperClipJobs)
    .set({ ...patch, state: to })
    .where(eq(clipperClipJobs.id, job.id));
  if (run.cancelledAt !== null || isOpen(to)) return { runFinished: false };
  const [open] = await tx
    .select({ n: count() })
    .from(clipperClipJobs)
    .where(
      and(
        eq(clipperClipJobs.runId, run.id),
        inArray(clipperClipJobs.state, [...OPEN_STATES]),
      ),
    );
  return { runFinished: isOpen(job.state) && (open?.n ?? 0) === 0 };
}

export function isOpen(state: ClipJobState): boolean {
  return OPEN_STATES.includes(state);
}

/**
 * Moves a clip's pipeline on to `stage`, if it's going through with this clip job (it may have been
 * sent through again since) and hasn't already ended.
 */
export async function setPipelineStage(
  db: Db,
  job: Pick<ClipJobRow, 'id' | 'clipId'>,
  stage: PipelineStage,
): Promise<void> {
  await db
    .update(clipperClips)
    .set({ pipelineStage: stage, pipelineUpdatedAt: new Date() })
    .where(
      and(
        eq(clipperClips.id, job.clipId),
        eq(clipperClips.pipelineClipJobId, job.id),
        ne(clipperClips.pipelineStage, stage),
        notInArray(clipperClips.pipelineStage, [...FINAL_STAGES]),
      ),
    );
}

/** What the pipeline's stage is for a clip job, once analysis is past. */
export function stageOf(
  job: Pick<ClipJobRow, 'state' | 'outcome'>,
): PipelineStage {
  switch (job.state) {
    case 'queued':
      return 'proxying';
    case 'processing':
      return 'analyzing';
    case 'cancelled':
      return 'cancelled';
    case 'failed':
      return 'failed';
    case 'done':
      return job.outcome === 'found' ? 'cutting' : 'nothing_found';
  }
}

/** A run with what its clip jobs add up to. */
export type RunSummary = {
  run: RunRow;
  status: RunStatus;
  counts: RunCounts;
  /** Of the done clip jobs, how many found something. */
  found: number;
  /** Every attempt's Gemini calls, including ones that failed. */
  spendUsd: number;
  /** When the last of its clip jobs ended, once it's finished. */
  finishedAt: Date | null;
};

export async function runSummary(
  db: Db,
  runId: string,
): Promise<RunSummary | null> {
  const [run] = await db
    .select()
    .from(clipperRuns)
    .where(eq(clipperRuns.id, runId));
  if (!run) return null;

  const states = await db
    .select({ state: clipperClipJobs.state, n: count() })
    .from(clipperClipJobs)
    .where(eq(clipperClipJobs.runId, runId))
    .groupBy(clipperClipJobs.state);
  const counts: RunCounts = {
    queued: 0,
    processing: 0,
    done: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const { state, n } of states) counts[state] = n;

  const [totals] = await db
    .select({
      found:
        sql<number>`count(*) filter (where ${clipperClipJobs.outcome} = 'found')`.mapWith(
          Number,
        ),
      lastFinishedAt: max(clipperClipJobs.finishedAt),
    })
    .from(clipperClipJobs)
    .where(eq(clipperClipJobs.runId, runId));
  const [spend] = await db
    .select({
      usd: sql<number>`coalesce(sum(${clipperClipJobAttempts.costUsd}), 0)`.mapWith(
        Number,
      ),
    })
    .from(clipperClipJobAttempts)
    .innerJoin(
      clipperClipJobs,
      eq(clipperClipJobAttempts.clipJobId, clipperClipJobs.id),
    )
    .where(eq(clipperClipJobs.runId, runId));

  const open = counts.queued + counts.processing;
  const jobs = Object.values(counts).reduce((a, b) => a + b, 0);
  // A run with no clip jobs yet (a rerun being filled) is running, not finished.
  const status: RunStatus =
    run.cancelledAt !== null
      ? 'cancelled'
      : open > 0 || jobs === 0
        ? 'running'
        : 'finished';
  return {
    run,
    status,
    counts,
    found: totals?.found ?? 0,
    spendUsd: spend?.usd ?? 0,
    finishedAt: status === 'finished' ? (totals?.lastFinishedAt ?? null) : null,
  };
}
