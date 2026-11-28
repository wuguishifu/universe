import { v } from 'convex/values';

import { internal } from '../_generated/api';
import { internalMutation } from '../_generated/server';

import { fileNameOf } from './helpers';

/**
 * Moves album data saved while the bucket's folders were its identity onto the fields that
 * replaced them: every item gets its `fileName` and `source`, and `path` and `lastSeenScanAt` are
 * cleared everywhere. Safe to run more than once. Runs itself a page at a time until it's done:
 *
 *   nx convex convex-app -- run album/migrations:backfillIdentity [--prod]
 *
 * Once it's done on every deployment, the fields can be made required and the old ones dropped.
 */
export const backfillIdentity = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    if (cursor === undefined) {
      for (const album of await ctx.db.query('albumAlbums').collect()) {
        if (album.lastSeenScanAt !== undefined) {
          await ctx.db.patch('albumAlbums', album._id, {
            lastSeenScanAt: undefined,
          });
        }
      }
    }

    const page = await ctx.db
      .query('albumItems')
      .paginate({ cursor: cursor ?? null, numItems: 200 });
    let patched = 0;
    for (const item of page.page) {
      if (
        item.fileName !== undefined &&
        item.source !== undefined &&
        item.path === undefined &&
        item.lastSeenScanAt === undefined
      ) {
        continue;
      }
      await ctx.db.patch('albumItems', item._id, {
        fileName: fileNameOf(item),
        source: item.source ?? 'import',
        path: undefined,
        lastSeenScanAt: undefined,
      });
      patched++;
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.album.migrations.backfillIdentity,
        { cursor: page.continueCursor },
      );
    }
    return { patched, isDone: page.isDone };
  },
});
