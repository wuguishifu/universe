import { type Infer } from 'convex/values';

import { type Doc, type Id } from '../_generated/dataModel';
import { type MutationCtx } from '../_generated/server';

import { legacyFields, newShape } from './legacy';
import {
  type clipInput,
  type ClipJobState,
  type PipelineStage,
  type RunCounts,
} from './validators';

export const EMPTY_COUNTS: RunCounts = {
  queued: 0,
  processing: 0,
  done: 0,
  failed: 0,
  cancelled: 0,
};

export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * Moves a clip job to `to` and its run's counts with it. Finishes the run once nothing in it is
 * queued or processing. Returns the run as it is now, and whether this finished it.
 */
export async function moveClipJob(
  ctx: MutationCtx,
  job: Doc<'clipperClipJobs'>,
  to: ClipJobState,
  patch: Partial<Doc<'clipperClipJobs'>> = {},
  runPatch: { found?: number; spendUsd?: number } = {},
): Promise<{ run: Doc<'clipperRuns'>; finished: boolean }> {
  const run = await ctx.db.get('clipperRuns', job.runId);
  if (!run) throw new Error(`Run ${job.runId} is gone`);

  await ctx.db.patch('clipperClipJobs', job._id, { ...patch, state: to });
  const counts = { ...run.counts };
  counts[job.state] -= 1;
  counts[to] += 1;
  const finished =
    run.status === 'running' && counts.queued === 0 && counts.processing === 0;
  const updated: Partial<Doc<'clipperRuns'>> = {
    counts,
    found: run.found + (runPatch.found ?? 0),
    spendUsd: run.spendUsd + (runPatch.spendUsd ?? 0),
    ...(finished && { status: 'finished', finishedAt: Date.now() }),
  };
  await ctx.db.patch('clipperRuns', run._id, updated);
  return { run: { ...run, ...updated }, finished };
}

/** Counts a Gemini call's cost toward today's total (see CLIPPER_DAILY_SPEND_LIMIT_USD). */
export async function addDailySpend(ctx: MutationCtx, costUsd: number) {
  if (costUsd <= 0) return;
  const day = utcDay(Date.now());
  const row = await ctx.db
    .query('clipperDailySpend')
    .withIndex('by_day', (q) => q.eq('day', day))
    .unique();
  if (row) {
    await ctx.db.patch('clipperDailySpend', row._id, {
      spendUsd: row.spendUsd + costUsd,
    });
  } else {
    await ctx.db.insert('clipperDailySpend', { day, spendUsd: costUsd });
  }
}

export async function dailySpend(
  ctx: MutationCtx,
  day: string,
): Promise<number> {
  const row = await ctx.db
    .query('clipperDailySpend')
    .withIndex('by_day', (q) => q.eq('day', day))
    .unique();
  return row?.spendUsd ?? 0;
}

/**
 * Saves a clip by its hash, or updates it: the latest submission knows best where it is now.
 * Writes the new `legacy` and `proxy` alongside the old fields (see legacy.ts).
 */
export async function upsertClip(
  ctx: MutationCtx,
  clip: Infer<typeof clipInput> & Partial<Pick<Doc<'clipperClips'>, 'raw'>>,
): Promise<Id<'clipperClips'>> {
  const existing = await ctx.db
    .query('clipperClips')
    .withIndex('by_sha256', (q) => q.eq('sha256', clip.sha256))
    .unique();
  if (!existing) {
    return await ctx.db.insert('clipperClips', { ...clip, ...newShape(clip) });
  }
  // A field the resubmission leaves out (a Medal ID, say) keeps its value at the top level, as
  // patch leaves it alone, so `legacy` is built from both too: the two shapes stay in step.
  await ctx.db.patch('clipperClips', existing._id, {
    ...clip,
    ...newShape({ ...legacyFields(existing), ...clip }),
  });
  return existing._id;
}

/**
 * The clip's job in the run: a new one, queued, or the one it already has (each clip is analyzed
 * once per run). Doesn't touch the run's counts: add up the new ones and patch the run once.
 */
export async function addClipToRun(
  ctx: MutationCtx,
  run: Doc<'clipperRuns'>,
  clipId: Id<'clipperClips'>,
  sha256: string,
): Promise<{ job: Doc<'clipperClipJobs'>; isNew: boolean }> {
  const existing = await ctx.db
    .query('clipperClipJobs')
    .withIndex('by_run_clip', (q) =>
      q.eq('runId', run._id).eq('clipId', clipId),
    )
    .unique();
  if (existing) return { job: existing, isNew: false };
  const fields = {
    runId: run._id,
    clipId,
    sha256,
    state: 'queued' as const,
    attempts: 0,
    usage: { input: 0, audioInput: 0, output: 0, thinking: 0 },
    costUsd: 0,
  };
  const id = await ctx.db.insert('clipperClipJobs', fields);
  return {
    job: { ...fields, _id: id, _creationTime: Date.now() },
    isNew: true,
  };
}

/** Counts `added` new clip jobs as queued, and makes the run 'running' again. */
export async function queueInRun(
  ctx: MutationCtx,
  run: Doc<'clipperRuns'>,
  added: number,
) {
  if (added === 0) return;
  await ctx.db.patch('clipperRuns', run._id, {
    counts: { ...run.counts, queued: run.counts.queued + added },
    status: 'running',
    finishedAt: undefined,
  });
}

export const FINAL_STAGES: ReadonlySet<PipelineStage> = new Set([
  'ready',
  'nothing_found',
  'failed',
  'cancelled',
]);

/**
 * Moves a clip's pipeline on to `stage`, if it's going through with this clip job (it may have
 * been sent through again since) and hasn't already ended.
 */
export async function setPipelineStage(
  ctx: MutationCtx,
  job: Pick<Doc<'clipperClipJobs'>, '_id' | 'clipId'>,
  stage: PipelineStage,
) {
  const clip = await ctx.db.get('clipperClips', job.clipId);
  const pipeline = clip?.pipeline;
  if (!clip || !pipeline || pipeline.clipJobId !== job._id) return;
  if (pipeline.stage === stage || FINAL_STAGES.has(pipeline.stage)) return;
  await ctx.db.patch('clipperClips', clip._id, {
    pipeline: { ...pipeline, stage, updatedAt: Date.now() },
  });
}
