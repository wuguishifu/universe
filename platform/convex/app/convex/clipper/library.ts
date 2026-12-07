import { ConvexError, v } from 'convex/values';

import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { appMutation, appQuery } from '../access/functions';

import { libraryPage } from './libraryIndex';
import { clipperSigner } from './share';
import { cutVisibility } from './validators';

// The signed-in user's own cuts, for the clips site: listing them, renaming them, and choosing who
// can see them.

const clipperQuery = appQuery('clipper');
const clipperMutation = appMutation('clipper');

/** As long as an analyzed segment's title can be (SEGMENT_LIMITS in the clipper contracts). */
export const MAX_TITLE_LENGTH = 100;

/** How many cuts a page of the library holds. */
export const LIBRARY_PAGE_SIZE = 48;

/**
 * A page (from 1) of the user's current cuts (not superseded), newest recording first, with what a
 * grid needs, and how many there are in all. A page past the end has no cuts.
 */
export const page = clipperQuery({
  args: { page: v.number(), signingWindow: v.number() },
  handler: async (ctx, { page, signingWindow }) => {
    if (!Number.isInteger(page) || page < 1) {
      throw new ConvexError({ code: 'bad_page' as const });
    }
    const sign = clipperSigner(signingWindow);
    const { total, cutIds } = await libraryPage(
      ctx,
      ctx.viewer.userId,
      page,
      LIBRARY_PAGE_SIZE,
    );
    const cuts = await Promise.all(
      cutIds.map((id) => ctx.db.get('clipperCuts', id)),
    );
    return {
      total,
      pageCount: Math.ceil(total / LIBRARY_PAGE_SIZE),
      cuts: await Promise.all(
        cuts
          .filter((cut) => cut !== null)
          .map(async (cut) => ({
            cutId: cut._id,
            title: cut.title,
            category: cut.category,
            game: cut.game ?? null,
            recordedAt: cut.recordedAt ?? null,
            durationSec: cut.durationSec ?? null,
            visibility: cut.visibility,
            visibilityVersion: cut.visibilityVersion,
            thumbnailUrl: await sign(cut.thumbnail),
          })),
      ),
    };
  },
});

/** Renames one of the user's cuts: trimmed, 1 to MAX_TITLE_LENGTH characters. */
export const rename = clipperMutation({
  args: { cutId: v.string(), title: v.string() },
  handler: async (ctx, { cutId, title }) => {
    const id = await ownCut(ctx, ctx.viewer.userId, cutId);
    const trimmed = title.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_TITLE_LENGTH) {
      throw new ConvexError({
        code: 'invalid_title' as const,
        maxLength: MAX_TITLE_LENGTH,
      });
    }
    await ctx.db.patch('clipperCuts', id, { title: trimmed });
  },
});

/**
 * Makes one of the user's cuts public or private. A change moves `visibilityVersion` on, so a link
 * copied afterwards is new to link previews. Returns the version share links should carry.
 */
export const setVisibility = clipperMutation({
  args: { cutId: v.string(), visibility: cutVisibility },
  handler: async (ctx, { cutId, visibility }) => {
    const id = await ownCut(ctx, ctx.viewer.userId, cutId);
    const cut = await ctx.db.get('clipperCuts', id);
    if (!cut) throw new ConvexError({ code: 'not_found' as const });
    if (cut.visibility === visibility) return cut.visibilityVersion;
    const visibilityVersion = cut.visibilityVersion + 1;
    await ctx.db.patch('clipperCuts', id, { visibility, visibilityVersion });
    return visibilityVersion;
  },
});

/** The cut's ID, if it's the user's; `not_found` for anyone else's, as for one that doesn't exist. */
async function ownCut(
  ctx: QueryCtx,
  userId: Id<'users'>,
  rawCutId: string,
): Promise<Id<'clipperCuts'>> {
  const cutId = ctx.db.normalizeId('clipperCuts', rawCutId);
  const cut = cutId && (await ctx.db.get('clipperCuts', cutId));
  if (!cut || cut.userId !== userId) {
    throw new ConvexError({ code: 'not_found' as const });
  }
  return cut._id;
}
