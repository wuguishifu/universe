import { ConvexError, v } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from '../_generated/server';

import { albumMutation, albumQuery } from './auth';
import { edgeReadyItem } from './helpers';
import { publicAlbum, signerFor } from './media';
import { slugify, uniqueSlug } from './slugs';

/**
 * Reads and `create` for janktm-web, for anyone with a `janktm` grant, and `adminCreate` for the
 * CLI. Every query that returns media takes `signingWindow`: pass
 * `Math.floor(Date.now() / SIGNING_WINDOW_MS)` (see ./signing.ts).
 */

/**
 * Every album: empty ones first (newest made first), so a new album is there to upload into, then
 * the rest by their latest item, newest first.
 */
export const list = albumQuery({
  args: { signingWindow: v.number() },
  handler: async (ctx, { signingWindow }) => {
    const sign = signerFor(signingWindow);
    const albums = (await ctx.db.query('albumAlbums').collect()).sort(
      (a, b) =>
        Number(a.endAt !== undefined) - Number(b.endAt !== undefined) ||
        (b.endAt ?? b._creationTime) - (a.endAt ?? a._creationTime) ||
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

/** Longest title `create` takes. */
const MAX_TITLE_LENGTH = 200;

/**
 * Makes an empty album to upload into, from janktm-web. Its slug comes from the title, made
 * unique, and doesn't change with it.
 *
 * @throws ConvexError `empty_title`, `title_too_long`.
 */
export const create = albumMutation({
  args: { title: v.string() },
  handler: async (ctx, { title }) => await insertAlbum(ctx, title),
});

/**
 * `create`, from the CLI (or the dashboard), which has no signed-in user:
 *
 *   nx convex convex-app -- run album/albums:adminCreate '{"title": "2022-06-12 Graduation"}'
 */
export const adminCreate = internalMutation({
  args: { title: v.string() },
  handler: async (ctx, { title }) => await insertAlbum(ctx, title),
});

async function insertAlbum(
  ctx: MutationCtx,
  rawTitle: string,
): Promise<{ albumId: Id<'albumAlbums'>; slug: string }> {
  const title = rawTitle.trim();
  if (!title) throw new ConvexError({ code: 'empty_title' as const });
  if (title.length > MAX_TITLE_LENGTH) {
    throw new ConvexError({ code: 'title_too_long' as const });
  }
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
}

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
