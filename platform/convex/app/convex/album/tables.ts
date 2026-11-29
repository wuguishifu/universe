import { defineTable } from 'convex/server';
import { v } from 'convex/values';

import {
  derivatives,
  itemBackup,
  itemJob,
  itemKind,
  itemStatus,
  mediaInfo,
  s3Location,
  s3Object,
  takenAtSource,
  uploadStatus,
} from './validators';

/**
 * The janktm photo album. These tables are the source of truth: an album is a row here (made with
 * `albums:create` from the app, or `albums:adminCreate` from the CLI), and an item is a row
 * pointing at its original in S3, wherever that object's key happens to be. Items are added by
 * uploading from the app (see ./uploads.ts).
 */
export const albumTables = {
  albumAlbums: defineTable({
    /** For URLs, e.g. "2022-06-12-graduation". Set once, so links survive title edits. */
    slug: v.string(),
    /**
     * Edit it freely. A date it starts with ("2022-06-12 Graduation") is a capture time of last
     * resort for its uploads.
     */
    title: v.string(),
    /** Unset means the first ready item. */
    coverItemId: v.optional(v.id('albumItems')),
    itemCount: v.number(),
    readyCount: v.number(),
    /** The first and last ready items' `takenAt`. */
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    /**
     * When the album happened (ms since the epoch), set by hand. Albums are sorted by it, or by
     * `_creationTime` while it's unset. Existing albums got their `startAt` (see
     * `albums:backfillCreatedAt`).
     */
    createdAt: v.optional(v.number()),
  }).index('by_slug', ['slug']),

  /** A photo or video (a Live Photo is one photo item with `motion`). */
  albumItems: defineTable({
    albumId: v.id('albumAlbums'),
    /** For display and downloads, e.g. "IMG_5974.HEIC". */
    fileName: v.string(),
    kind: itemKind,
    /** Any key in any bucket: nothing reads meaning into it. */
    original: s3Object,
    /**
     * The original's CRC64NVME (base64), as Garage computed it from the upload. Two items of an
     * album with the same one (and size) are the same file. Imported items get theirs from their
     * backups.
     */
    checksumCrc64nvme: v.optional(v.string()),
    /** For a `duplicate`: the item of its album it's a copy of. */
    duplicateOf: v.optional(v.id('albumItems')),
    /** A Live Photo's video. Only imported Live Photos have one: an upload is always one file. */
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
    backup: v.optional(itemBackup),
  })
    .index('by_album_status_takenAt', ['albumId', 'status', 'takenAt'])
    /** In creation order, which jobs completing can't reorder (unlike `status`), for paging. */
    .index('by_album', ['albumId'])
    /** Failed and stuck backups, to retry them. */
    .index('by_backup_status', ['backup.status'])
    /** An album's items by content, for finding duplicates. */
    .index('by_album_checksum', ['albumId', 'checksumCrc64nvme']),

  /**
   * A file someone is adding to an album from the app (see ./uploads.ts). It goes into the incoming
   * bucket first; janktm-service moves it into the originals bucket and makes it an item.
   */
  albumUploads: defineTable({
    albumId: v.id('albumAlbums'),
    uploaderId: v.id('users'),
    /** Cleaned (see `cleanFileName`), for the item and its download. */
    fileName: v.string(),
    kind: itemKind,
    /** From the file name's extension, not the browser. */
    contentType: v.string(),
    /** What the browser said, and what the upload's URLs are signed for. */
    sizeBytes: v.number(),
    /** The file's last-modified time as the browser has it, a last resort for `takenAt`. */
    lastModified: v.optional(v.number()),
    /** Where the browser puts it, in the incoming bucket. */
    incoming: s3Location,
    /** For a multipart upload: S3's ID for it, once it's started, and how many parts it has. */
    multipart: v.optional(
      v.object({ uploadId: v.optional(v.string()), partCount: v.number() }),
    ),
    status: uploadStatus,
    itemId: v.optional(v.id('albumItems')),
    error: v.optional(v.string()),
  })
    /** By status, oldest first: janktm-service's queue, and expiring abandoned uploads. */
    .index('by_status', ['status'])
    .index('by_uploader_status', ['uploaderId', 'status']),

  /**
   * Work for janktm-service that comes from the app rather than from the service itself. Convex
   * can't reach the service (or Garage), so the service watches these (`tasks:pending`), does them
   * and takes them off (`tasks:done`). Each is safe to do twice. One that can never work is set
   * aside as failed (`tasks:fail`), so it doesn't hold up the rest; see `tasks:retryFailed`.
   * - `queue`: queue an item's processing and backup (e.g. a duplicate someone said to keep).
   * - `delete`: delete these objects (e.g. a duplicate someone removed).
   */
  albumTasks: defineTable({
    task: v.union(
      v.object({ kind: v.literal('queue'), itemId: v.id('albumItems') }),
      v.object({ kind: v.literal('delete'), objects: v.array(s3Location) }),
    ),
    /** Set once the service gave up on it for good. */
    failedAt: v.optional(v.number()),
    error: v.optional(v.string()),
  })
    /** Tasks still to do (no `failedAt`), oldest first. */
    .index('by_failedAt', ['failedAt']),
};
