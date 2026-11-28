import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';

import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

import { albumQuery } from './auth';
import { signDerivative, signerFor } from './media';
import type { Signer } from './signing';
import { basename } from './slugs';

/**
 * A page of an album's ready items, oldest first, with what a grid needs: the thumbnail, and the
 * hover loop for anything that moves. `getItem` has the rest.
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
        q.eq('albumId', albumId).eq('status', 'ready'),
      )
      .paginate(paginationOpts);
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (item) => ({
          ...summary(item),
          thumb: await signDerivative(sign, item.derivatives.thumb),
          hover: await signDerivative(sign, item.derivatives.hover),
        })),
      ),
    };
  },
});

/**
 * One ready item, with its lightbox image, video, and a download of the original, plus the items
 * either side of it in `list`'s order (with their lightbox images, so the client can preload them).
 */
export const get = albumQuery({
  args: { itemId: v.string(), signingWindow: v.number() },
  handler: async (ctx, { itemId: rawId, signingWindow }) => {
    const sign = signerFor(signingWindow);
    const itemId = ctx.db.normalizeId('albumItems', rawId);
    const item = itemId && (await ctx.db.get('albumItems', itemId));
    if (!item || item.status !== 'ready') return null;
    const { derivatives: d } = item;
    const [prev, next] = await Promise.all([
      neighborOf(ctx, item, 'prev'),
      neighborOf(ctx, item, 'next'),
    ]);
    const signNeighbor = async (neighbor: Doc<'albumItems'> | null) =>
      neighbor && {
        id: neighbor._id,
        display: await signDerivative(sign, neighbor.derivatives.display),
      };
    return {
      ...summary(item),
      thumb: await signDerivative(sign, d.thumb),
      display: await signDerivative(sign, d.display),
      hover: await signDerivative(sign, d.hover),
      preview: await signDerivative(sign, d.preview),
      original: await signOriginal(sign, item),
      prev: await signNeighbor(prev),
      next: await signNeighbor(next),
    };
  },
});

/**
 * The ready item before or after `item` in its album, by `takenAt` and then creation time (the
 * index's implicit last field), which is the order `list` pages through. Items often share a
 * `takenAt` (everything dated by its folder does), so ties are broken the same way.
 */
async function neighborOf(
  ctx: QueryCtx,
  item: Doc<'albumItems'>,
  direction: 'prev' | 'next',
): Promise<Doc<'albumItems'> | null> {
  const order = direction === 'prev' ? 'desc' : 'asc';
  const sameTime = await ctx.db
    .query('albumItems')
    .withIndex('by_album_status_takenAt', (q) => {
      const tied = q
        .eq('albumId', item.albumId)
        .eq('status', 'ready')
        .eq('takenAt', item.takenAt);
      return direction === 'prev'
        ? tied.lt('_creationTime', item._creationTime)
        : tied.gt('_creationTime', item._creationTime);
    })
    .order(order)
    .first();
  if (sameTime) return sameTime;
  return await ctx.db
    .query('albumItems')
    .withIndex('by_album_status_takenAt', (q) => {
      const ready = q.eq('albumId', item.albumId).eq('status', 'ready');
      return direction === 'prev'
        ? ready.lt('takenAt', item.takenAt)
        : ready.gt('takenAt', item.takenAt);
    })
    .order(order)
    .first();
}

function summary(item: Doc<'albumItems'>) {
  return {
    id: item._id,
    albumId: item.albumId,
    kind: item.kind,
    isLivePhoto: item.motion !== undefined,
    name: basename(item.path),
    path: item.path,
    takenAt: item.takenAt,
    width: item.width ?? null,
    height: item.height ?? null,
    durationMs: item.media.durationMs ?? null,
  };
}

async function signOriginal(sign: Signer, item: Doc<'albumItems'>) {
  return {
    url: await sign(item.original, { downloadName: basename(item.path) }),
    sizeBytes: item.original.sizeBytes,
  };
}
