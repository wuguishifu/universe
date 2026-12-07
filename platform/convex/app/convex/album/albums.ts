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
 * `Math.floor(Date.now() / SIGNING_WINDOW_MS)` (see common/signing.ts).
 */

/**
 * Every album, newest first by `createdAt`, or by when it was made while that's unset (so a new
 * album is at the top, there to upload into).
 */
export const list = albumQuery({
  args: { signingWindow: v.number() },
  handler: async (ctx, { signingWindow }) => {
    const sign = signerFor(signingWindow);
    const albums = (await ctx.db.query('albumAlbums').collect()).sort(
      (a, b) =>
        (b.createdAt ?? b._creationTime) - (a.createdAt ?? a._creationTime) ||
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
 * unique, and doesn't change with it. `createdAt` is optional (see `setCreatedAt`).
 *
 * @throws ConvexError `empty_title`, `title_too_long`, `invalid_date`.
 */
export const create = albumMutation({
  args: { title: v.string(), createdAt: v.optional(v.number()) },
  handler: async (ctx, args) => await insertAlbum(ctx, args),
});

/**
 * `create`, from the CLI (or the dashboard), which has no signed-in user:
 *
 *   nx convex convex-app -- run album/albums:adminCreate '{"title": "2022-06-12 Graduation"}'
 */
export const adminCreate = internalMutation({
  args: { title: v.string(), createdAt: v.optional(v.number()) },
  handler: async (ctx, args) => await insertAlbum(ctx, args),
});

/**
 * Sets when the album happened, which it's sorted by, or clears it (with null) so it's sorted by
 * when it was made.
 *
 * @throws ConvexError `not_found`, `invalid_date`.
 */
export const setCreatedAt = albumMutation({
  args: {
    albumId: v.id('albumAlbums'),
    createdAt: v.union(v.number(), v.null()),
  },
  handler: async (ctx, { albumId, createdAt }) => {
    const album = await ctx.db.get('albumAlbums', albumId);
    if (!album) throw new ConvexError({ code: 'not_found' as const });
    if (createdAt !== null) assertValidDate(createdAt);
    await ctx.db.patch('albumAlbums', albumId, {
      createdAt: createdAt ?? undefined,
    });
  },
});

/**
 * Gives albums without a `createdAt` their `startAt`, for albums from before `createdAt` existed.
 * Empty albums are left alone (`empty` counts them). Run it once, right after deploying:
 *
 *   nx convex convex-app -- run album/albums:backfillCreatedAt
 *
 * Don't run it again: by then an unset `createdAt` can be a date someone cleared, or left empty
 * on a new album, and this would overwrite it. Delete it once it's run.
 */
export const backfillCreatedAt = internalMutation({
  args: {},
  handler: async (ctx) => {
    let updated = 0;
    let empty = 0;
    for (const album of await ctx.db.query('albumAlbums').collect()) {
      if (album.createdAt !== undefined) continue;
      if (album.startAt === undefined) {
        empty++;
        continue;
      }
      await ctx.db.patch('albumAlbums', album._id, {
        createdAt: album.startAt,
      });
      updated++;
    }
    return { updated, empty };
  },
});

async function insertAlbum(
  ctx: MutationCtx,
  args: { title: string; createdAt?: number },
): Promise<{ albumId: Id<'albumAlbums'>; slug: string }> {
  const title = args.title.trim();
  if (!title) throw new ConvexError({ code: 'empty_title' as const });
  if (title.length > MAX_TITLE_LENGTH) {
    throw new ConvexError({ code: 'title_too_long' as const });
  }
  if (args.createdAt !== undefined) assertValidDate(args.createdAt);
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
    createdAt: args.createdAt,
  });
  return { albumId, slug };
}

/** A whole number of ms, in years photos could be from (1900 to 2200). */
function assertValidDate(at: number): void {
  if (
    !Number.isInteger(at) ||
    at < Date.UTC(1900, 0, 1) ||
    at > Date.UTC(2200, 0, 1)
  ) {
    throw new ConvexError({ code: 'invalid_date' as const });
  }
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
