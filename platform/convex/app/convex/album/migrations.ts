import { v } from 'convex/values';

import { internal } from '../_generated/api';
import { internalMutation } from '../_generated/server';

/** Items patched per run; each run schedules the next until there are none left. */
const BATCH = 500;

/**
 * Unsets what only the retired import scan used: albums' `prefix` and items' `source`. Run it once
 * per deployment, then drop those fields from ./tables.ts and delete this file:
 *
 *   nx convex convex-app -- run album/migrations:dropScanFields
 */
export const dropScanFields = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor = null }) => {
    if (cursor === null) {
      for (const album of await ctx.db.query('albumAlbums').collect()) {
        if (album.prefix !== undefined) {
          await ctx.db.patch('albumAlbums', album._id, { prefix: undefined });
        }
      }
    }
    const page = await ctx.db
      .query('albumItems')
      .paginate({ numItems: BATCH, cursor });
    for (const item of page.page) {
      if (item.source !== undefined) {
        await ctx.db.patch('albumItems', item._id, { source: undefined });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.album.migrations.dropScanFields,
        {
          cursor: page.continueCursor,
        },
      );
    }
  },
});
