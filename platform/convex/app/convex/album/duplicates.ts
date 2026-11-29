import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

import { albumMutation, albumQuery } from './auth';
import { derivativesFor, newJob, updateAlbumStats } from './helpers';
import { signDerivative, signerFor } from './media';
import { DERIVATIVE_KINDS, type S3Location } from './validators';

/**
 * Uploads that were byte for byte a file already in their album (see `addItem`). They're kept out
 * of the album, unprocessed and not backed up, until someone looks: `remove` deletes them, and
 * `keep` makes them items like any other.
 */

/** Most items one `remove` or `keep` takes. */
const MAX_IDS = 100;
/** `count` stops counting here. */
const COUNT_CAP = 99;

/**
 * A page of an album's duplicates, oldest first by `takenAt`, each with the item it's a copy of.
 * A duplicate has no thumbnail of its own, but it's the same file, so the original's is its.
 */
export const list = albumQuery({
  args: {
    albumId: v.id('albumAlbums'),
    paginationOpts: paginationOptsValidator,
    signingWindow: v.number(),
  },
  handler: async (ctx, { albumId, paginationOpts, signingWindow }) => {
    const sign = signerFor(signingWindow);
    const page = await ctx.db
      .query('albumItems')
      .withIndex('by_album_status_takenAt', (q) =>
        q.eq('albumId', albumId).eq('status', 'duplicate'),
      )
      .paginate(paginationOpts);
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (item) => {
          const of = item.duplicateOf
            ? await ctx.db.get('albumItems', item.duplicateOf)
            : null;
          return {
            id: item._id,
            name: item.fileName,
            kind: item.kind,
            sizeBytes: item.original.sizeBytes,
            addedAt: item._creationTime,
            of: of && {
              id: of._id,
              name: of.fileName,
              /** Only a ready item can be opened in the album. */
              ready: of.status === 'ready',
              addedAt: of._creationTime,
              thumb: await signDerivative(sign, of.derivatives.thumb),
              durationMs: of.media.durationMs ?? null,
            },
          };
        }),
      ),
    };
  },
});

/** How many duplicates an album has, up to `COUNT_CAP` (`more` says there are more). */
export const count = albumQuery({
  args: { albumId: v.id('albumAlbums') },
  handler: async (ctx, { albumId }) => {
    const items = await ctx.db
      .query('albumItems')
      .withIndex('by_album_status_takenAt', (q) =>
        q.eq('albumId', albumId).eq('status', 'duplicate'),
      )
      .take(COUNT_CAP + 1);
    return {
      count: Math.min(items.length, COUNT_CAP),
      more: items.length > COUNT_CAP,
    };
  },
});

/**
 * Deletes duplicates: their items now, and their files (by janktm-service, see `albumTasks`).
 * Anything that isn't a duplicate (any more) is left alone. Returns how many were removed.
 *
 * @throws ConvexError `too_many_items`.
 */
export const remove = albumMutation({
  args: { itemIds: v.array(v.string()) },
  handler: async (ctx, { itemIds }) => {
    const items = await duplicatesOf(ctx, itemIds);
    for (const item of items) {
      await ctx.db.delete('albumItems', item._id);
      await ctx.db.insert('albumTasks', {
        task: { kind: 'delete', objects: objectsOf(item) },
      });
    }
    return { removed: items.length };
  },
});

/**
 * Makes duplicates items like any other: listed once they're processed, and backed up (queued by
 * janktm-service, see `albumTasks`). Anything that isn't a duplicate (any more) is left alone.
 * Returns how many were kept.
 *
 * @throws ConvexError `too_many_items`.
 */
export const keep = albumMutation({
  args: { itemIds: v.array(v.string()) },
  handler: async (ctx, { itemIds }) => {
    const items = await duplicatesOf(ctx, itemIds);
    const added = new Map<Id<'albumAlbums'>, number>();
    for (const item of items) {
      await ctx.db.patch('albumItems', item._id, {
        status: 'pending',
        duplicateOf: undefined,
        job: newJob(derivativesFor(item.kind, item.motion !== undefined)),
        backup: { status: 'queued', queuedAt: Date.now() },
      });
      await ctx.db.insert('albumTasks', {
        task: { kind: 'queue', itemId: item._id },
      });
      added.set(item.albumId, (added.get(item.albumId) ?? 0) + 1);
    }
    // Duplicates aren't counted, so each is one more item now.
    for (const [albumId, items] of added) {
      await updateAlbumStats(ctx, albumId, { items });
    }
    return { kept: items.length };
  },
});

/** The items with these IDs that are duplicates, each once. */
async function duplicatesOf(
  ctx: MutationCtx,
  rawIds: string[],
): Promise<Doc<'albumItems'>[]> {
  if (rawIds.length > MAX_IDS) {
    throw new ConvexError({ code: 'too_many_items' as const });
  }
  const items: Doc<'albumItems'>[] = [];
  for (const rawId of new Set(rawIds)) {
    const id = ctx.db.normalizeId('albumItems', rawId);
    const item = id && (await ctx.db.get('albumItems', id));
    if (item?.status === 'duplicate') items.push(item);
  }
  return items;
}

/** Every object an item has: its original, and anything made from it (a duplicate has none yet). */
function objectsOf(item: Doc<'albumItems'>): S3Location[] {
  const objects: S3Location[] = [item.original, ...(item.garbage ?? [])];
  if (item.motion) objects.push(item.motion);
  for (const kind of DERIVATIVE_KINDS) {
    const derivative = item.derivatives[kind];
    if (derivative) objects.push(derivative);
  }
  return objects.map(({ bucket, key }) => ({ bucket, key }));
}
