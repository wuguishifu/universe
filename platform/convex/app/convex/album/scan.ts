import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import {
  mutation,
  type MutationCtx,
  query,
  type QueryCtx,
} from '../_generated/server';

import { assertJanktmSecret, janktmSecret } from './auth';
import {
  derivativesFor,
  type JobInput,
  newJob,
  toJobInput,
  updateAlbumStats,
} from './helpers';
import { slugify, uniqueSlug } from './slugs';
import {
  type S3Location,
  type S3Object,
  scannedItem,
  scannedItemWithMetadata,
} from './validators';

/**
 * The import scan, as janktm-service runs it over the originals bucket (or one folder of it).
 * It adds what's new and keeps imported items in step with their objects, matching them by key,
 * so an item moved to another album stays there. It never deletes anything unless told to prune.
 * 1. For each batch of a folder's listed files, `diffItems` says which are new or changed; the
 *    service reads metadata for just those, then `upsertItems` saves the batch (new items go in
 *    the folder's album) and returns the jobs to queue.
 * 2. `importedItems`, a page at a time, has the imported items under what was scanned. The ones
 *    whose originals weren't listed are missing: the scan reports them, or with `prune`, deletes
 *    their derivatives and then them with `deleteItems`.
 */

/** Most items one `deleteItems` takes. */
const PRUNE_BATCH = 200;

/**
 * For each listed item, by its original's key: `new` and `changed` ones need their metadata
 * read; `managed` ones aren't imports, so the scan leaves them alone.
 */
export const diffItems = query({
  args: { secret: janktmSecret, items: v.array(scannedItem) },
  handler: async (ctx, { secret, items }) => {
    assertJanktmSecret(secret);
    return await Promise.all(
      items.map(async (item) => {
        const existing = await itemAt(ctx, item.original);
        const state: 'new' | 'changed' | 'unchanged' | 'managed' = !existing
          ? 'new'
          : existing.source !== 'import'
            ? 'managed'
            : isChanged(existing, item)
              ? 'changed'
              : 'unchanged';
        return { key: item.original.key, state };
      }),
    );
  },
});

/**
 * Saves a batch of one folder's listed items:
 * - `changed`: new or changed items, with their metadata. New ones go in the album for `prefix`
 *   (made if there isn't one yet) as `pending`; changed ones stay in whatever album they're in,
 *   showing their old derivatives until the new ones are done.
 * - `unchanged`: the rest's keys in `bucket`.
 *
 * Returns the jobs to queue: one per new or changed item, plus any still queued from before (in
 * case the service stopped before queueing them; queueing one again is a no-op).
 */
export const upsertItems = mutation({
  args: {
    secret: janktmSecret,
    prefix: v.string(),
    bucket: v.string(),
    changed: v.array(scannedItemWithMetadata),
    unchanged: v.array(v.string()),
  },
  handler: async (ctx, { secret, prefix, bucket, changed, unchanged }) => {
    assertJanktmSecret(secret);

    const toQueue: JobInput[] = [];
    /** Albums whose items changed, with how many of them are new. */
    const touched = new Map<Id<'albumAlbums'>, number>();
    let homeId: Id<'albumAlbums'> | undefined;
    for (const item of changed) {
      const existing = await itemAt(ctx, item.original);
      // Added through the app meanwhile: not the scan's.
      if (existing && existing.source !== 'import') continue;
      const job = newJob(derivativesFor(item.kind, item.motion !== undefined));
      const fields = {
        kind: item.kind,
        original: item.original,
        motion: item.motion,
        media: item.media,
        takenAt: item.takenAt,
        takenAtSource: item.takenAtSource,
        job,
      };
      let itemId: Id<'albumItems'>;
      if (existing) {
        itemId = existing._id;
        await ctx.db.patch('albumItems', itemId, fields);
        touched.set(existing.albumId, touched.get(existing.albumId) ?? 0);
      } else {
        homeId ??= await albumFor(ctx, prefix);
        itemId = await ctx.db.insert('albumItems', {
          ...fields,
          albumId: homeId,
          fileName: item.fileName,
          source: 'import',
          status: 'pending',
          derivatives: {},
        });
        touched.set(homeId, (touched.get(homeId) ?? 0) + 1);
      }
      const saved = await ctx.db.get('albumItems', itemId);
      if (saved) toQueue.push(toJobInput(saved));
    }

    for (const key of unchanged) {
      const existing = await itemAt(ctx, { bucket, key });
      // Gone since `diffItems`, or never there: the next scan will see it as new.
      if (!existing || existing.source !== 'import') continue;
      if (existing.job?.state === 'queued') toQueue.push(toJobInput(existing));
    }

    let added = 0;
    for (const [albumId, items] of touched) {
      await updateAlbumStats(ctx, albumId, { items });
      added += items;
    }
    return { toQueue, added };
  },
});

/**
 * A page of the imported items whose originals are in `bucket`, under `prefix/` if there is one,
 * by key. Items added through the app aren't included.
 */
export const importedItems = query({
  args: {
    secret: janktmSecret,
    bucket: v.string(),
    prefix: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { secret, bucket, prefix, paginationOpts }) => {
    assertJanktmSecret(secret);
    if (prefix !== undefined && (prefix === '' || prefix.includes('/'))) {
      throw new ConvexError({ code: 'bad_prefix' as const });
    }
    const page = await ctx.db
      .query('albumItems')
      .withIndex('by_original', (q) => {
        const inBucket = q.eq('original.bucket', bucket);
        // '0' is the character after '/', so this is every key starting with `prefix/`.
        return prefix === undefined
          ? inBucket
          : inBucket
              .gte('original.key', `${prefix}/`)
              .lt('original.key', `${prefix}0`);
      })
      .paginate(paginationOpts);
    return {
      ...page,
      page: page.page
        .filter((item) => item.source === 'import')
        .map((item) => ({ itemId: item._id, key: item.original.key })),
    };
  },
});

/**
 * Prunes missing items, once their derivatives are gone: deletes each one that's still an import
 * of `key` (whose original hasn't been replaced meanwhile).
 */
export const deleteItems = mutation({
  args: {
    secret: janktmSecret,
    items: v.array(v.object({ itemId: v.id('albumItems'), key: v.string() })),
  },
  handler: async (ctx, { secret, items }) => {
    assertJanktmSecret(secret);
    if (items.length > PRUNE_BATCH) {
      throw new ConvexError({ code: 'too_many_items' as const });
    }
    const removed = new Map<
      Id<'albumAlbums'>,
      { items: number; ready: number; ids: Set<Id<'albumItems'>> }
    >();
    for (const { itemId, key } of items) {
      const item = await ctx.db.get('albumItems', itemId);
      // Gone already (a retry), or not the one that went missing.
      if (!item || item.source !== 'import' || item.original.key !== key) continue;
      const counts = removed.get(item.albumId) ?? {
        items: 0,
        ready: 0,
        ids: new Set(),
      };
      counts.items++;
      if (item.status === 'ready') counts.ready++;
      counts.ids.add(item._id);
      removed.set(item.albumId, counts);
      await ctx.db.delete('albumItems', item._id);
    }

    let deleted = 0;
    for (const [albumId, counts] of removed) {
      const album = await ctx.db.get('albumAlbums', albumId);
      if (!album) continue;
      if (album.coverItemId && counts.ids.has(album.coverItemId)) {
        await ctx.db.patch('albumAlbums', albumId, { coverItemId: undefined });
      }
      await updateAlbumStats(ctx, albumId, {
        items: -counts.items,
        ready: -counts.ready,
      });
      deleted += counts.items;
    }
    return { deleted };
  },
});

/** The album the scan adds a folder's new files to, made the first time it has any. */
async function albumFor(
  ctx: MutationCtx,
  prefix: string,
): Promise<Id<'albumAlbums'>> {
  const existing = await ctx.db
    .query('albumAlbums')
    .withIndex('by_prefix', (q) => q.eq('prefix', prefix))
    .first();
  if (existing) return existing._id;
  const slug = await uniqueSlug(slugify(prefix), async (candidate) => {
    const taken = await ctx.db
      .query('albumAlbums')
      .withIndex('by_slug', (q) => q.eq('slug', candidate))
      .first();
    return taken !== null;
  });
  return await ctx.db.insert('albumAlbums', {
    slug,
    title: prefix,
    prefix,
    itemCount: 0,
    readyCount: 0,
  });
}

async function itemAt(
  ctx: QueryCtx,
  { bucket, key }: S3Location,
): Promise<Doc<'albumItems'> | null> {
  return await ctx.db
    .query('albumItems')
    .withIndex('by_original', (q) =>
      q.eq('original.bucket', bucket).eq('original.key', key),
    )
    .first();
}

function isChanged(
  existing: Doc<'albumItems'>,
  item: { kind: string; original: S3Object; motion?: S3Object },
): boolean {
  return (
    existing.kind !== item.kind ||
    !sameObject(existing.original, item.original) ||
    !sameObject(existing.motion, item.motion)
  );
}

function sameObject(a: S3Object | undefined, b: S3Object | undefined) {
  if (!a || !b) return a === b;
  return (
    a.bucket === b.bucket &&
    a.key === b.key &&
    a.etag === b.etag &&
    a.sizeBytes === b.sizeBytes
  );
}
