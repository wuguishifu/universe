import { ConvexError, type Infer, v } from 'convex/values';

import { type Doc } from '../_generated/dataModel';
import { mutation, type MutationCtx, query } from '../_generated/server';

import { assertClipperSecret, clipperSecret } from './auth';
import { cutRow } from './cutRows';
import {
  insertCuts,
  newCutVisibility,
  supersedeOtherCuts,
  toClipStatus,
} from './cuts';
import {
  addClipToRun,
  EMPTY_COUNTS,
  FINAL_STAGES,
  findOrCreateClip,
  moveClipJob,
  queueInRun,
} from './helpers';
import {
  clipFields,
  clipStatus,
  cutFile,
  type pipeline as pipelineValidator,
  type PipelineStage,
  runOptions,
  s3Object,
} from './validators';

/**
 * A clip for a recording about to be uploaded: the owner's clip with the same original (checksum
 * and size), or a new one. No owner is clipper's own API token.
 */
export const createClip = mutation({
  args: {
    secret: clipperSecret,
    userId: v.optional(v.id('users')),
    clip: clipFields,
  },
  handler: async (ctx, { secret, userId, clip }) => {
    assertClipperSecret(secret);
    return await findOrCreateClip(ctx, {
      ...clip,
      ...(userId !== undefined && { userId }),
    });
  },
});

/**
 * Records the multipart upload clipper-service started for a clip's original, unless one already
 * is (two requests at once): returns the one to use, so the loser aborts its own.
 */
export const startUpload = mutation({
  args: {
    secret: clipperSecret,
    clipId: v.id('clipperClips'),
    uploadId: v.string(),
  },
  handler: async (ctx, { secret, clipId, uploadId }) => {
    assertClipperSecret(secret);
    const clip = await ctx.db.get('clipperClips', clipId);
    if (!clip) throw new ConvexError({ code: 'not_found' as const });
    if (clip.upload) return { uploadId: clip.upload.uploadId };
    await ctx.db.patch('clipperClips', clipId, {
      upload: { uploadId, startedAt: Date.now() },
    });
    return { uploadId };
  },
});

/**
 * Ends a clip's multipart upload, if it's still this one: completed (with where the original now
 * is), or aborted.
 */
export const endUpload = mutation({
  args: {
    secret: clipperSecret,
    clipId: v.id('clipperClips'),
    uploadId: v.string(),
    raw: v.optional(s3Object),
  },
  handler: async (ctx, { secret, clipId, uploadId, raw }) => {
    assertClipperSecret(secret);
    const clip = await ctx.db.get('clipperClips', clipId);
    if (!clip) throw new ConvexError({ code: 'not_found' as const });
    if (clip.upload?.uploadId !== uploadId) return;
    await ctx.db.patch('clipperClips', clipId, {
      upload: undefined,
      ...(raw && { raw }),
    });
  },
});

/**
 * Sends an uploaded recording through the pipeline: saves where its original and proxy are, and
 * gives it a clip job in the 'auto' run with these options and prompt version (made if there
 * isn't one, so changing either starts a new run). Says whether to queue the pipeline's flow:
 * only while the clip job is still queued, so a clip that's been through with these options isn't
 * sent again, while a retried request (the flow may not have been added) queues it again, which
 * is a no-op for a flow already in Redis.
 */
export const add = mutation({
  args: {
    secret: clipperSecret,
    clipId: v.string(),
    raw: s3Object,
    proxy: v.object({ bucket: v.string(), key: v.string() }),
    options: runOptions,
    promptVersion: v.number(),
  },
  handler: async (
    ctx,
    { secret, clipId: rawClipId, raw, proxy, options, promptVersion },
  ) => {
    assertClipperSecret(secret);
    const clipId = ctx.db.normalizeId('clipperClips', rawClipId);
    const clip = clipId && (await ctx.db.get('clipperClips', clipId));
    if (!clip) throw new ConvexError({ code: 'not_found' as const });
    const { run, created } = await autoRun(ctx, options, promptVersion);
    await ctx.db.patch('clipperClips', clip._id, { raw, proxy });
    const { job, isNew } = await addClipToRun(ctx, run, clip._id);
    await queueInRun(ctx, run, isNew ? 1 : 0);

    let stage = clip.pipeline?.stage;
    if (clip.pipeline?.clipJobId !== job._id) {
      // New, or sent through again with other options: it starts over.
      stage = job.state === 'queued' ? 'proxying' : stageOf(job);
      await ctx.db.patch('clipperClips', clip._id, {
        pipeline: {
          clipJobId: job._id,
          runId: run._id,
          stage,
          updatedAt: Date.now(),
        },
      });
    }
    return {
      clipJobId: job._id,
      runId: run._id,
      runCreated: created,
      stage: stage ?? 'proxying',
      queue: job.state === 'queued',
    };
  },
});

/**
 * Ends a clip's time through the pipeline, from its finalize job: with its cuts, with nothing to
 * cut (nothing found, or the run was cancelled), or failed. A clip job left unfinished (its proxy
 * failed, or its worker was lost) fails with it. Safe to retry.
 *
 * Its cuts start as the owner's clipperSettings say. Once it's ready or found nothing, it
 * supersedes the cuts of the clip's earlier clip jobs; a failed or cancelled one leaves them.
 */
export const finish = mutation({
  args: {
    secret: clipperSecret,
    clipJobId: v.string(),
    result: v.union(
      v.object({ kind: v.literal('cut'), cuts: v.array(cutFile) }),
      v.object({ kind: v.literal('skipped') }),
      v.object({ kind: v.literal('failed'), error: v.string() }),
    ),
  },
  handler: async (ctx, { secret, clipJobId: rawClipJobId, result }) => {
    assertClipperSecret(secret);
    const clipJobId = ctx.db.normalizeId('clipperClipJobs', rawClipJobId);
    const job = clipJobId && (await ctx.db.get('clipperClipJobs', clipJobId));
    if (!job) throw new ConvexError({ code: 'not_found' as const });
    const clip = await ctx.db.get('clipperClips', job.clipId);
    const pipeline = clip?.pipeline;
    if (!clip || !pipeline || pipeline.clipJobId !== job._id) {
      // Sent through again since; that time's finalize job will end it.
      return { stage: null, superseded: true };
    }
    if (FINAL_STAGES.has(pipeline.stage)) {
      return { stage: pipeline.stage, superseded: false };
    }

    let finished: Pick<
      Infer<typeof pipelineValidator>,
      'stage' | 'error' | 'failedAt'
    >;
    if (result.kind === 'cut') {
      const segments =
        job.outcome?.status === 'found' ? job.outcome.segments : [];
      const visibility = await newCutVisibility(ctx, clip.userId);
      const rows = result.cuts.flatMap((file) => {
        const segment = segments[file.index];
        if (!segment) return [];
        return [
          cutRow({
            clip,
            job,
            index: file.index,
            segment,
            visibility,
            made: { file },
          }),
        ];
      });
      await insertCuts(ctx, job._id, rows);
      finished = { stage: 'ready' };
    } else if (result.kind === 'skipped') {
      const stage = stageOf(job);
      finished = FINAL_STAGES.has(stage)
        ? { stage, error: stage === 'failed' ? job.error : undefined }
        : {
            stage: 'failed',
            failedAt: pipeline.stage,
            error: `Nothing was cut, but the clip job is ${job.state}`,
          };
    } else {
      if (job.state === 'queued' || job.state === 'processing') {
        await moveClipJob(ctx, job, 'failed', {
          error: result.error,
          finishedAt: Date.now(),
        });
      }
      finished = {
        stage: 'failed',
        failedAt: pipeline.stage,
        // The clip job's own error says it better than the ffmpeg job that relayed it.
        error: job.state === 'failed' && job.error ? job.error : result.error,
      };
    }
    if (finished.stage === 'ready' || finished.stage === 'nothing_found') {
      await supersedeOtherCuts(ctx, clip._id, job._id);
    }

    const { cuts: _cuts, ...rest } = pipeline;
    await ctx.db.patch('clipperClips', clip._id, {
      pipeline: { ...rest, ...finished, updatedAt: Date.now() },
    });
    return { stage: finished.stage, superseded: false };
  },
});

/**
 * A clip job's outcome and its clip's original, for rebuilding the cut when an analyze job is
 * retried after its clip job was already done.
 */
export const get = query({
  args: { secret: clipperSecret, clipJobId: v.string() },
  handler: async (ctx, { secret, clipJobId: rawClipJobId }) => {
    assertClipperSecret(secret);
    const clipJobId = ctx.db.normalizeId('clipperClipJobs', rawClipJobId);
    const job = clipJobId && (await ctx.db.get('clipperClipJobs', clipJobId));
    const clip = job && (await ctx.db.get('clipperClips', job.clipId));
    if (!job || !clip) return null;
    return {
      state: job.state,
      outcome: job.outcome,
      clip: {
        clipId: clip._id,
        durationSec: clip.durationSec,
        raw: clip.raw,
      },
    };
  },
});

/** A clip, with its pipeline. */
export const getClip = query({
  args: { secret: clipperSecret, clipId: v.string() },
  handler: async (ctx, { secret, clipId: rawClipId }) => {
    assertClipperSecret(secret);
    const clipId = ctx.db.normalizeId('clipperClips', rawClipId);
    return clipId ? await ctx.db.get('clipperClips', clipId) : null;
  },
});

/** A clip as its owner sees it, with its pipeline's cuts: what GET /api/clips/:clipId returns. */
export const getClipStatus = query({
  args: { secret: clipperSecret, clipId: v.string() },
  returns: v.union(clipStatus, v.null()),
  handler: async (ctx, { secret, clipId: rawClipId }) => {
    assertClipperSecret(secret);
    const clipId = ctx.db.normalizeId('clipperClips', rawClipId);
    const clip = clipId && (await ctx.db.get('clipperClips', clipId));
    return clip ? await toClipStatus(ctx, clip) : null;
  },
});

/**
 * The latest 'auto' run, if it has exactly these options and prompt version, or a new one. Only
 * the latest: going back to earlier options starts a new run rather than finding the old one,
 * where clips sent through since would already be done and never be cut again.
 */
async function autoRun(
  ctx: MutationCtx,
  options: Infer<typeof runOptions>,
  promptVersion: number,
): Promise<{ run: Doc<'clipperRuns'>; created: boolean }> {
  const latest = await ctx.db
    .query('clipperRuns')
    .withIndex('by_source', (q) => q.eq('source', 'auto'))
    .order('desc')
    .filter((q) => q.neq(q.field('status'), 'cancelled'))
    .first();
  if (
    latest &&
    latest.promptVersion === promptVersion &&
    canonical(latest.options) === canonical(options)
  ) {
    return { run: latest, created: false };
  }

  const fields = {
    label: 'pipeline',
    source: 'auto' as const,
    options,
    promptVersion,
    status: 'running' as const,
    counts: EMPTY_COUNTS,
    found: 0,
    spendUsd: 0,
  };
  const id = await ctx.db.insert('clipperRuns', fields);
  return {
    run: { ...fields, _id: id, _creationTime: Date.now() },
    created: true,
  };
}

/** The options as a string that's the same for equal options, whatever their keys' order. */
function canonical(options: Infer<typeof runOptions>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(options)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

/** What a clip job's state means for the pipeline, once analysis is past. */
function stageOf(job: Doc<'clipperClipJobs'>): PipelineStage {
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
      return job.outcome?.status === 'found' ? 'cutting' : 'nothing_found';
  }
}
