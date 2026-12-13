import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * The janktm photo album, owned by janktm-service. Users live in Convex (Convex Auth), so a user
 * ID is a Convex user ID as text, with no foreign key. Enum values match the zod enums in
 * `@projects/janktm-contracts`.
 *
 * Two triggers keep `albums.updated_at` current. They're in the schema's first migration
 * (0021_janktm_album.sql) because drizzle can't describe them.
 */
export const albumPgSchema = pgSchema('janktm_album');

export const ALBUM_ITEM_KINDS = ['photo', 'video'] as const;
export const albumItemKind = albumPgSchema.enum('item_kind', ALBUM_ITEM_KINDS);

/**
 * - `pending`: never processed, so it has no thumbnail and isn't listed.
 * - `ready`: has its thumbnail, so it's listed. Stays `ready` while it's reprocessed.
 * - `failed`: its first processing failed (see its job's `error`), so it isn't listed.
 */
export const ALBUM_ITEM_STATUSES = ['pending', 'ready', 'failed'] as const;
export const albumItemStatus = albumPgSchema.enum(
  'item_status',
  ALBUM_ITEM_STATUSES,
);

/** Which of janktm-service's capture time sources won, best first. */
export const ALBUM_TAKEN_AT_SOURCES = [
  /** EXIF DateTimeOriginal with OffsetTimeOriginal, or Apple's QuickTime creationdate. */
  'metadata',
  /** EXIF DateTimeOriginal without an offset, read in the service's default time zone. */
  'metadataLocal',
  /** A video's mvhd creation time (UTC). */
  'mvhd',
  'filename',
  /** The date the album's title starts with. */
  'folder',
  /** When the file was uploaded, or the browser's last-modified time for it. */
  'lastModified',
] as const;
export const albumTakenAtSource = albumPgSchema.enum(
  'taken_at_source',
  ALBUM_TAKEN_AT_SOURCES,
);

/**
 * - `thumb`: for the grid, fit within 512px. A video's is its poster frame.
 * - `display`: for the lightbox, fit within 2048px. A video's is its poster frame.
 * - `hover`: a short muted loop for videos and Live Photos.
 * - `preview`: a web-playable 1080p H.264 copy of a video.
 */
export const ALBUM_DERIVATIVE_KINDS = [
  'thumb',
  'display',
  'hover',
  'preview',
] as const;
export const albumDerivativeKind = albumPgSchema.enum(
  'derivative_kind',
  ALBUM_DERIVATIVE_KINDS,
);

export const ALBUM_JOB_STATES = ['queued', 'failed'] as const;
export const albumJobState = albumPgSchema.enum('job_state', ALBUM_JOB_STATES);

export const ALBUM_BACKUP_STATUSES = ['queued', 'done', 'failed'] as const;
export const albumBackupStatus = albumPgSchema.enum(
  'backup_status',
  ALBUM_BACKUP_STATUSES,
);

/**
 * An upload from the app, from its first URL to what it became:
 * - `uploading`: the browser has URLs and is sending the file.
 * - `uploaded`: the browser says it's all there, and janktm-service is checking and promoting it.
 * - `done`: it's `item_id` now, which is processed like any other item.
 * - `duplicate`: its album already had the file (`duplicate_of_item_id`), so it was dropped.
 * - `failed`: see `error`.
 * - `aborted`: the browser gave up on it, or it was never finished (`error` 'expired').
 */
export const ALBUM_UPLOAD_STATUSES = [
  'uploading',
  'uploaded',
  'done',
  'duplicate',
  'failed',
  'aborted',
] as const;
export const albumUploadStatus = albumPgSchema.enum(
  'upload_status',
  ALBUM_UPLOAD_STATUSES,
);

/**
 * Time-ordered UUIDs, so IDs sort by creation and index well. `janktm_album.uuidv7()` is defined in
 * the schema's first migration rather than using the one Postgres 18 has built in, so the schema
 * works on older servers too.
 */
const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`janktm_album.uuidv7()`);
const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
/** The Convex ID a row had before it moved here, so old links can be redirected. */
const legacyId = () => text('legacy_id');

export const albumAlbums = albumPgSchema.table(
  'albums',
  {
    id: id(),
    legacyId: legacyId(),
    /** For URLs, e.g. "2022-06-12-graduation". Set once, so links survive title edits. */
    slug: text('slug').notNull(),
    /** A date it starts with ("2022-06-12 Graduation") is a capture time of last resort. */
    title: text('title').notNull(),
    /** Unset means the first ready item. */
    coverItemId: uuid('cover_item_id').references(
      (): AnyPgColumn => albumItems.id,
      { onDelete: 'set null' },
    ),
    /** When the album happened, set by hand. Albums are sorted by it, or by `created_at` without. */
    happenedAt: timestamp('happened_at', { withTimezone: true }),
    createdAt: createdAt(),
    /**
     * When the album last changed: any edit to it, or one of its items being listed or unlisted
     * (becoming ready, or a ready one deleted or moved). Kept by triggers, so it can't be missed.
     */
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('albums_slug_unique').on(table.slug),
    uniqueIndex('albums_legacy_id_idx')
      .on(table.legacyId)
      .where(sql`${table.legacyId} IS NOT NULL`),
  ],
);

/** A photo or video. A Live Photo is one photo with a `motion` video. */
export const albumItems = albumPgSchema.table(
  'items',
  {
    id: id(),
    legacyId: legacyId(),
    albumId: uuid('album_id')
      .notNull()
      .references(() => albumAlbums.id),
    /** For display and downloads, e.g. "IMG_5974.HEIC". */
    fileName: text('file_name').notNull(),
    kind: albumItemKind('kind').notNull(),
    status: albumItemStatus('status').notNull().default('pending'),
    /** Any key in any bucket: nothing reads meaning into it. */
    originalBucket: text('original_bucket').notNull(),
    originalKey: text('original_key').notNull(),
    originalEtag: text('original_etag').notNull(),
    originalSizeBytes: bigint('original_size_bytes', {
      mode: 'number',
    }).notNull(),
    /**
     * The original's CRC64NVME (base64), as S3 has it. An album holds each file once: an upload
     * with the same checksum and size as one of its items is a duplicate.
     */
    checksumCrc64nvme: text('checksum_crc64nvme').notNull(),
    /** A Live Photo's video. Only imported Live Photos have one: an upload is always one file. */
    motionBucket: text('motion_bucket'),
    motionKey: text('motion_key'),
    motionEtag: text('motion_etag'),
    motionSizeBytes: bigint('motion_size_bytes', { mode: 'number' }),
    // What janktm-service read from the original. All optional: files lie.
    /** As stored, before `orientation` or `rotation_deg`. */
    mediaWidth: integer('media_width'),
    mediaHeight: integer('media_height'),
    durationMs: integer('duration_ms'),
    /** EXIF orientation, 1 to 8. */
    orientation: smallint('orientation'),
    /** A video's display rotation, in degrees clockwise. */
    rotationDeg: smallint('rotation_deg'),
    /** A video with an HDR transfer function (HLG or PQ), which needs tone mapping. */
    hdr: boolean('hdr'),
    /** The same for a Live Photo's motion. */
    motionHdr: boolean('motion_hdr'),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    takenAtSource: albumTakenAtSource('taken_at_source').notNull(),
    /** As displayed (after rotation), from the display derivative once there is one. */
    width: integer('width'),
    height: integer('height'),
    /** Unset for items imported from folders before uploads. */
    uploadedBy: text('uploaded_by'),
    createdAt: createdAt(),
  },
  (table) => [
    unique('items_album_id_checksum_size_unique').on(
      table.albumId,
      table.checksumCrc64nvme,
      table.originalSizeBytes,
    ),
    uniqueIndex('items_legacy_id_idx')
      .on(table.legacyId)
      .where(sql`${table.legacyId} IS NOT NULL`),
    // An album's listing, and the items either side of one: by when they were taken, then by ID.
    index('items_ready_album_id_taken_at_idx')
      .on(table.albumId, table.takenAt, table.id)
      .where(sql`${table.status} = 'ready'`),
    check(
      'items_motion_check',
      sql`num_nonnulls(${table.motionBucket}, ${table.motionKey}, ${table.motionEtag}, ${table.motionSizeBytes}) IN (0, 4)`,
    ),
  ],
);

/** A file generated from an item, in the derived bucket. */
export const albumDerivatives = albumPgSchema.table(
  'derivatives',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => albumItems.id, { onDelete: 'cascade' }),
    kind: albumDerivativeKind('kind').notNull(),
    bucket: text('bucket').notNull(),
    key: text('key').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.kind] })],
);

/**
 * An item's latest processing job, until it completes. Its results only apply while its `token`
 * is the item's: queueing a new job (a reprocess) replaces the row and makes the old one's results
 * stale.
 */
export const albumItemJobs = albumPgSchema.table('item_jobs', {
  itemId: uuid('item_id')
    .primaryKey()
    .references(() => albumItems.id, { onDelete: 'cascade' }),
  /** Also the job's idempotency key in BullMQ. */
  token: uuid('token').notNull().unique(),
  state: albumJobState('state').notNull().default('queued'),
  derivatives: albumDerivativeKind('derivatives').array().notNull(),
  error: text('error'),
  queuedAt: timestamp('queued_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * An item's original's copy in the backup store, made by backups-worker. Items imported before
 * uploads have none: they were backed up by other means.
 * - `queued`: set with the item, before its backup is queued, so one that never got queued (or
 *   never reported back) can still be found and retried.
 * - `done`: the copy is there, checked end to end by its CRC64NVME.
 * - `failed`: every attempt failed (see `error`).
 */
export const albumItemBackups = albumPgSchema.table(
  'item_backups',
  {
    itemId: uuid('item_id')
      .primaryKey()
      .references(() => albumItems.id, { onDelete: 'cascade' }),
    status: albumBackupStatus('status').notNull(),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
    bucket: text('bucket'),
    key: text('key'),
    /** Null in a bucket without versioning. */
    versionId: text('version_id'),
    /** The whole object's CRC64NVME, base64, as S3 has it. */
    checksumCrc64nvme: text('checksum_crc64nvme'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    storageClass: text('storage_class'),
    backedUpAt: timestamp('backed_up_at', { withTimezone: true }),
    error: text('error'),
    failedAt: timestamp('failed_at', { withTimezone: true }),
  },
  (table) => [
    // Failed and stuck backups, to retry them.
    index('item_backups_unfinished_idx')
      .on(table.status, table.queuedAt)
      .where(sql`${table.status} <> 'done'`),
    check(
      'item_backups_status_check',
      sql`CASE ${table.status}
        WHEN 'queued' THEN ${table.queuedAt} IS NOT NULL
        WHEN 'done' THEN num_nonnulls(${table.bucket}, ${table.key}, ${table.checksumCrc64nvme}, ${table.sizeBytes}, ${table.storageClass}, ${table.backedUpAt}) = 6
        WHEN 'failed' THEN ${table.error} IS NOT NULL AND ${table.failedAt} IS NOT NULL
      END`,
    ),
  ],
);

/**
 * Objects to delete: derivatives a newer job replaced, until janktm-service has deleted them. Kept
 * here, in the transaction that replaced them, so a delete that fails is retried.
 */
export const albumPendingDeletes = albumPgSchema.table(
  'pending_deletes',
  {
    bucket: text('bucket').notNull(),
    key: text('key').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.bucket, table.key] })],
);

/**
 * A file someone is adding to an album from the app. It goes into the incoming bucket first;
 * janktm-service checks it, moves it into the originals bucket and makes it an item.
 */
export const albumUploads = albumPgSchema.table(
  'uploads',
  {
    id: id(),
    albumId: uuid('album_id')
      .notNull()
      .references(() => albumAlbums.id),
    uploaderId: text('uploader_id').notNull(),
    /** Cleaned, for the item and its download. */
    fileName: text('file_name').notNull(),
    kind: albumItemKind('kind').notNull(),
    /** From the file name's extension, not the browser. */
    contentType: text('content_type').notNull(),
    /** What the browser said, and what the upload's URLs are signed for. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** The file's last-modified time as the browser has it, a last resort for `taken_at`. */
    lastModified: timestamp('last_modified', { withTimezone: true }),
    incomingBucket: text('incoming_bucket').notNull(),
    incomingKey: text('incoming_key').notNull(),
    /** For a multipart upload, how many parts it has; null for a single PUT. */
    partCount: integer('part_count'),
    /** S3's ID for a multipart upload, once it's started. */
    s3UploadId: text('s3_upload_id'),
    status: albumUploadStatus('status').notNull().default('uploading'),
    itemId: uuid('item_id').references(() => albumItems.id, {
      onDelete: 'set null',
    }),
    duplicateOfItemId: uuid('duplicate_of_item_id').references(
      () => albumItems.id,
      { onDelete: 'set null' },
    ),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // janktm-service's queue, and expiring abandoned uploads, oldest first.
    index('uploads_status_created_at_idx').on(table.status, table.createdAt),
    index('uploads_uploader_id_status_idx').on(table.uploaderId, table.status),
  ],
);
