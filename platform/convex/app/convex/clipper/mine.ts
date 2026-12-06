import { v } from 'convex/values';

import { appQuery } from '../access/functions';

import { toClipStatus } from './cuts';
import { clipStatus } from './validators';

const clipperQuery = appQuery('clipper');

/** How many clips `recent` gives at most. */
const MAX_RECENT = 50;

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
    return await Promise.all(clips.map((clip) => toClipStatus(ctx, clip)));
  },
});

/** `limit` as a whole number from 1 to MAX_RECENT; MAX_RECENT if it's missing or not finite. */
function recentCount(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return MAX_RECENT;
  return Math.max(1, Math.min(Math.floor(limit), MAX_RECENT));
}
