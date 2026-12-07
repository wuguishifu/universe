import { type Infer } from 'convex/values';

import { type Doc, type Id } from '../_generated/dataModel';
import { type MutationCtx, type QueryCtx } from '../_generated/server';

import { type CutFields, toListedCut } from './cutRows';
import { addToLibrary, removeFromLibrary } from './libraryIndex';
import { type clipStatus, type CutVisibility } from './validators';

/** What a user without a clipperSettings row has. */
export const DEFAULT_CLIPPER_SETTINGS: { defaultCutVisibility: CutVisibility } =
  { defaultCutVisibility: 'private' };

/**
 * What a new cut of this owner's starts as: their setting, or private. Cuts without an owner
 * (clipper's own API token) are always private, since nobody could make them public.
 */
export async function newCutVisibility(
  ctx: QueryCtx,
  userId: Id<'users'> | undefined,
): Promise<CutVisibility> {
  if (userId === undefined) return 'private';
  const settings = await ctx.db
    .query('clipperSettings')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
  return (
    settings?.defaultCutVisibility ??
    DEFAULT_CLIPPER_SETTINGS.defaultCutVisibility
  );
}

/** A clip job's cuts, in its segments' order. */
export async function clipJobCuts(
  ctx: QueryCtx,
  clipJobId: Id<'clipperClipJobs'>,
): Promise<Doc<'clipperCuts'>[]> {
  return await ctx.db
    .query('clipperCuts')
    .withIndex('by_clip_job_index', (q) => q.eq('clipJobId', clipJobId))
    .collect();
}

/**
 * Inserts the rows a clip job doesn't have yet (by segment index), so a retried finalize job or a
 * migration run again adds nothing. Returns how many it inserted.
 */
export async function insertCuts(
  ctx: MutationCtx,
  clipJobId: Id<'clipperClipJobs'>,
  rows: CutFields[],
): Promise<number> {
  const existing = new Set(
    (await clipJobCuts(ctx, clipJobId)).map((cut) => cut.index),
  );
  let inserted = 0;
  for (const row of rows) {
    if (existing.has(row.index)) continue;
    const id = await ctx.db.insert('clipperCuts', row);
    const cut = await ctx.db.get('clipperCuts', id);
    if (cut) await addToLibrary(ctx, cut);
    inserted++;
  }
  return inserted;
}

/** Marks the clip's cuts from every other clip job as replaced by this one's, out of its library. */
export async function supersedeOtherCuts(
  ctx: MutationCtx,
  clipId: Id<'clipperClips'>,
  clipJobId: Id<'clipperClipJobs'>,
): Promise<void> {
  const cuts = await ctx.db
    .query('clipperCuts')
    .withIndex('by_clip', (q) => q.eq('clipId', clipId))
    .collect();
  const now = Date.now();
  for (const cut of cuts) {
    if (cut.clipJobId === clipJobId || cut.supersededAt !== undefined) continue;
    await ctx.db.patch('clipperCuts', cut._id, { supersededAt: now });
    await removeFromLibrary(ctx, cut);
  }
}

/** The clip as its owner sees it, with its pipeline's cuts. */
export async function toClipStatus(
  ctx: QueryCtx,
  clip: Doc<'clipperClips'>,
): Promise<Infer<typeof clipStatus>> {
  const { pipeline } = clip;
  const cuts = pipeline
    ? (await clipJobCuts(ctx, pipeline.clipJobId)).flatMap((cut) => {
        const listed = toListedCut(cut);
        return listed ? [listed] : [];
      })
    : [];
  return {
    clipId: clip._id,
    checksumCrc64nvme: clip.checksumCrc64nvme,
    durationSec: clip.durationSec,
    game: clip.game,
    recordedAt: clip.recordedAt,
    pipeline: pipeline && {
      stage: pipeline.stage,
      clipJobId: pipeline.clipJobId,
      runId: pipeline.runId,
      error: pipeline.error,
      failedAt: pipeline.failedAt,
      cuts,
      updatedAt: new Date(pipeline.updatedAt).toISOString(),
    },
  };
}
