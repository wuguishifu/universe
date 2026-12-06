import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';

import { internal } from '../_generated/api';
import { type Id } from '../_generated/dataModel';
import { internalMutation, mutation, query } from '../_generated/server';

import { assertClipperSecret, clipperSecret } from './auth';
import {
  addClipToRun,
  EMPTY_COUNTS,
  moveClipJob,
  queueInRun,
} from './helpers';
import { runOptions, runSource } from './validators';

/** Cancelled clip jobs per transaction; a bigger run's cancel continues in scheduled ones. */
const CANCEL_BATCH = 500;

export const create = mutation({
  args: {
    secret: clipperSecret,
    options: runOptions,
    promptVersion: v.number(),
    source: runSource,
    label: v.optional(v.string()),
  },
  handler: async (ctx, { secret, ...run }) => {
    assertClipperSecret(secret);
    return await ctx.db.insert('clipperRuns', {
      ...run,
      status: 'running',
      counts: EMPTY_COUNTS,
      found: 0,
      spendUsd: 0,
    });
  },
});

/**
 * Adds existing clips to a run (rerunning another run's clips). Returns the clip jobs to queue:
 * the new ones, and ones already in the run that are still queued (so a retried request queues
 * whatever the first try didn't get to; queueing one twice is a no-op).
 */
export const addClips = mutation({
  args: {
    secret: clipperSecret,
    runId: v.string(),
    clipIds: v.array(v.id('clipperClips')),
  },
  handler: async (ctx, { secret, runId: rawRunId, clipIds }) => {
    assertClipperSecret(secret);
    const runId = ctx.db.normalizeId('clipperRuns', rawRunId);
    const run = runId && (await ctx.db.get('clipperRuns', runId));
    if (!run) throw new ConvexError({ code: 'not_found' as const });
    if (run.status === 'cancelled') {
      throw new ConvexError({ code: 'cancelled' as const });
    }

    const toQueue: Id<'clipperClipJobs'>[] = [];
    let added = 0;
    let alreadyInRun = 0;
    for (const clipId of clipIds) {
      if (!(await ctx.db.get('clipperClips', clipId))) continue;
      const { job, isNew } = await addClipToRun(ctx, run, clipId);
      if (isNew) {
        added++;
      } else {
        alreadyInRun++;
      }
      if (job.state === 'queued') toQueue.push(job._id);
    }

    await queueInRun(ctx, run, added);
    return { clipJobIds: toQueue, added, alreadyInRun, source: run.source };
  },
});

/**
 * Stops a run: its queued clip jobs are cancelled (in batches, for big runs), and clip jobs that
 * start later are skipped. Clip jobs already processing finish.
 */
export const cancel = mutation({
  args: { secret: clipperSecret, runId: v.string() },
  handler: async (ctx, { secret, runId: rawRunId }) => {
    assertClipperSecret(secret);
    const runId = ctx.db.normalizeId('clipperRuns', rawRunId);
    const run = runId && (await ctx.db.get('clipperRuns', runId));
    if (!run) throw new ConvexError({ code: 'not_found' as const });

    if (run.status !== 'running') return { cancelledJobs: 0 };

    await ctx.db.patch('clipperRuns', run._id, { status: 'cancelled' });
    await ctx.scheduler.runAfter(0, internal.clipper.runs.cancelQueued, {
      runId: run._id,
    });
    return { cancelledJobs: run.counts.queued };
  },
});

export const cancelQueued = internalMutation({
  args: { runId: v.id('clipperRuns') },
  handler: async (ctx, { runId }) => {
    const jobs = await ctx.db
      .query('clipperClipJobs')
      .withIndex('by_run_state', (q) =>
        q.eq('runId', runId).eq('state', 'queued'),
      )
      .take(CANCEL_BATCH);
    for (const job of jobs) {
      await moveClipJob(ctx, job, 'cancelled', { finishedAt: Date.now() });
    }
    if (jobs.length === CANCEL_BATCH) {
      await ctx.scheduler.runAfter(0, internal.clipper.runs.cancelQueued, {
        runId,
      });
    }
  },
});

export const get = query({
  args: { secret: clipperSecret, runId: v.string() },
  handler: async (ctx, { secret, runId: rawRunId }) => {
    assertClipperSecret(secret);
    const runId = ctx.db.normalizeId('clipperRuns', rawRunId);
    return runId ? await ctx.db.get('clipperRuns', runId) : null;
  },
});

/** Newest first. */
export const list = query({
  args: { secret: clipperSecret, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { secret, paginationOpts }) => {
    assertClipperSecret(secret);
    return await ctx.db
      .query('clipperRuns')
      .order('desc')
      .paginate(paginationOpts);
  },
});

/** A page of a run's clips' IDs, for rerunning them. */
export const clipIds = query({
  args: {
    secret: clipperSecret,
    runId: v.id('clipperRuns'),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { secret, runId, paginationOpts }) => {
    assertClipperSecret(secret);
    const page = await ctx.db
      .query('clipperClipJobs')
      .withIndex('by_run_clip', (q) => q.eq('runId', runId))
      .paginate(paginationOpts);
    return { ...page, page: page.page.map((job) => job.clipId) };
  },
});
