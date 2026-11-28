import { defineTable } from 'convex/server';
import { v } from 'convex/values';

import {
  derivatives,
  itemJob,
  itemKind,
  itemSource,
  itemStatus,
  mediaInfo,
  s3Location,
  s3Object,
  takenAtSource,
} from './validators';

/**
 * The janktm photo album. These tables are the source of truth: an album is a row here, and an
 * item is a row pointing at its original in S3, wherever that object's key happens to be. The
 * import scan (janktm-service) adds the originals bucket's folders to it, but it doesn't own
 * them: albums and items stay put however the bucket changes, unless a scan is told to prune.
 */
export const albumTables = {
  albumAlbums: defineTable({
    /** For URLs, e.g. "2022-06-12-graduation". Set once, so links survive title edits. */
    slug: v.string(),
    /** Edit it freely. An imported album starts as its folder's name. */
    title: v.string(),
    /**
     * The originals bucket folder the import scan adds new files from to this album, e.g.
     * "2022-06-12 GRADUATION!". Only albums the scan made have one.
     */
    prefix: v.optional(v.string()),
    /** Unset means the first ready item. */
    coverItemId: v.optional(v.id('albumItems')),
    itemCount: v.number(),
    readyCount: v.number(),
    /** The first and last ready items' `takenAt`. */
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    /** @deprecated Unused; `migrations.backfillIdentity` clears it. */
    lastSeenScanAt: v.optional(v.number()),
  })
    .index('by_slug', ['slug'])
    .index('by_prefix', ['prefix']),

  /** A photo or video (a Live Photo is one photo item with `motion`). */
  albumItems: defineTable({
    albumId: v.id('albumAlbums'),
    /**
     * For display and downloads, e.g. "IMG_5974.HEIC". Optional until
     * `migrations.backfillIdentity` has run; read it with `fileNameOf`.
     */
    fileName: v.optional(v.string()),
    /** How it got here. Unset (until `migrations.backfillIdentity` has run) is `import`. */
    source: v.optional(itemSource),
    kind: itemKind,
    /** Any key in any bucket: nothing reads meaning into it. */
    original: s3Object,
    motion: v.optional(s3Object),
    media: mediaInfo,
    /** When it was taken (ms since the epoch); see `takenAtSource` for how sure that is. */
    takenAt: v.number(),
    takenAtSource,
    /** As displayed (after rotation), from the display derivative once there is one. */
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    status: itemStatus,
    derivatives,
    job: v.optional(itemJob),
    /**
     * Derivatives that completed jobs replaced, for janktm-service to delete (then `clearGarbage`).
     * Kept here, in the transaction that replaced them, so a failed delete is retried.
     */
    garbage: v.optional(v.array(s3Location)),
    /** @deprecated The original's key has it; `migrations.backfillIdentity` clears it. */
    path: v.optional(v.string()),
    /** @deprecated Unused; `migrations.backfillIdentity` clears it. */
    lastSeenScanAt: v.optional(v.number()),
  })
    .index('by_album_status_takenAt', ['albumId', 'status', 'takenAt'])
    /** In creation order, which jobs completing can't reorder (unlike `status`), for paging. */
    .index('by_album', ['albumId'])
    .index('by_original', ['original.bucket', 'original.key']),
};
