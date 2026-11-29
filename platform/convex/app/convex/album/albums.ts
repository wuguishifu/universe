import { ConvexError, v } from 'convex/values';

import type { Doc } from '../_generated/dataModel';
import { internalMutation, type QueryCtx } from '../_generated/server';

import { albumQuery } from './auth';
import { edgeReadyItem } from './helpers';
import { publicAlbum, signerFor } from './media';
import { slugify, uniqueSlug } from './slugs';

/**
 * Reads for janktm-web, for anyone with a `janktm` grant, and `create` for the CLI. Every query
 * that returns media takes `signingWindow`: pass `Math.floor(Date.now() / SIGNING_WINDOW_MS)` (see
 * ./signing.ts).
 */

/**
 * Every album: empty ones first (newest made first), so a new album is there to upload into, then
 * the rest by date, newest first.
 */
export const list = albumQuery({
  args: { signingWindow: v.number() },
  handler: async (ctx, { signingWindow }) => {
    const sign = signerFor(signingWindow);
    const albums = (await ctx.db.query('albumAlbums').collect()).sort(
      (a, b) =>
        Number(a.startAt !== undefined) - Number(b.startAt !== undefined) ||
        (b.startAt ?? b._creationTime) - (a.startAt ?? a._creationTime) ||
        a.title.localeCompare(b.title),
    );
    return await Promise.all(
      albums.map(async (album) =>
        publicAlbum(sign, album, await coverOf(ctx, album)),
      ),
    );
  },
});

export const get = albumQuery({
  args: { slug: v.string(), signingWindow: v.number() },
  handler: async (ctx, { slug, signingWindow }) => {
    const sign = signerFor(signingWindow);
    const album = await ctx.db
      .query('albumAlbums')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .unique();
    if (!album) return null;
    return await publicAlbum(sign, album, await coverOf(ctx, album));
  },
});

/**
 * Makes an empty album to upload into, from the CLI (or the dashboard):
 *
 *   nx convex convex-app -- run album/albums:create '{"title": "2022-06-12 Graduation"}'
 *
 * Its slug comes from the title, made unique, and doesn't change with it.
 */
export const create = internalMutation({
  args: { title: v.string() },
  handler: async (ctx, args) => {
    const title = args.title.trim();
    if (!title) throw new ConvexError({ code: 'empty_title' as const });
    const slug = await uniqueSlug(slugify(title), async (candidate) => {
      const taken = await ctx.db
        .query('albumAlbums')
        .withIndex('by_slug', (q) => q.eq('slug', candidate))
        .first();
      return taken !== null;
    });
    const albumId = await ctx.db.insert('albumAlbums', {
      slug,
      title,
      itemCount: 0,
      readyCount: 0,
    });
    return { albumId, slug };
  },
});

/** The album's chosen cover while it's ready, else its first ready item. */
async function coverOf(
  ctx: QueryCtx,
  album: Doc<'albumAlbums'>,
): Promise<Doc<'albumItems'> | null> {
  if (album.coverItemId) {
    const cover = await ctx.db.get('albumItems', album.coverItemId);
    if (cover?.status === 'ready') return cover;
  }
  return await edgeReadyItem(ctx, album._id, 'asc');
}
