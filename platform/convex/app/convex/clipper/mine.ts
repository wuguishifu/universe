import { v } from 'convex/values';

import type { Doc } from '../_generated/dataModel';
import { appQuery } from '../access/functions';

import { cut, pipelineStage } from './validators';

const clipperQuery = appQuery('clipper');

/** How many clips `recent` gives at most. */
const MAX_RECENT = 50;

/**
 * A clip as its owner sees it: the shape of clipStatusSchema in the clipper contracts (what GET
 * /api/clips/:clipId returns), so the desktop app reads both with one type.
 */
const clipStatus = v.object({
  clipId: v.string(),
  checksumCrc64nvme: v.optional(v.string()),
  durationSec: v.number(),
  game: v.optional(v.string()),
  recordedAt: v.optional(v.string()),
  pipeline: v.optional(
    v.object({
      stage: pipelineStage,
      clipJobId: v.string(),
      runId: v.string(),
      error: v.optional(v.string()),
      failedAt: v.optional(pipelineStage),
      cuts: v.array(cut),
      /** ISO 8601. */
      updatedAt: v.string(),
    }),
  ),
});

/** The signed-in user's latest clips, newest first, for following them through the pipeline. */
export const recent = clipperQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(clipStatus),
  handler: async (ctx, { limit }) => {
    const clips = await ctx.db
      .query('clipperClips')
      .withIndex('by_user', (q) => q.eq('userId', ctx.viewer.userId))
      .order('desc')
      .take(recentCount(limit));
    return clips.map(toClipStatus);
  },
});

/** `limit` as a whole number from 1 to MAX_RECENT; MAX_RECENT if it's missing or not finite. */
function recentCount(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return MAX_RECENT;
  return Math.max(1, Math.min(Math.floor(limit), MAX_RECENT));
}

function toClipStatus(clip: Doc<'clipperClips'>) {
  const { pipeline } = clip;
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
      cuts: pipeline.cuts,
      updatedAt: new Date(pipeline.updatedAt).toISOString(),
    },
  };
}
