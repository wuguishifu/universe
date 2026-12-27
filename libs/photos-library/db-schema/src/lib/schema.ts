import {
  type BuildColumns,
  type BuildExtraConfigColumns,
  sql,
} from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  type PgColumnBuilderBase,
  type PgSchema,
  type PgTableExtraConfigValue,
  type PgTableWithColumns,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

const PG_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/**
 * Validates that a Postgres schema name is a safe unquoted identifier before interpolating it into
 * raw SQL (such as `<schema>.uuidv7()` column defaults).
 */
export function assertValidPgSchemaName(schemaName: string): void {
  if (!PG_IDENTIFIER.test(schemaName)) {
    throw new Error(
      `Invalid Postgres schema name "${schemaName}": expected lowercase letters, digits, and underscores starting with a letter or underscore`,
    );
  }
}

export const PHOTOS_LIBRARY_ITEM_KINDS = ['photo', 'video'] as const;
export type PhotosLibraryItemKind = (typeof PHOTOS_LIBRARY_ITEM_KINDS)[number];

/**
 * - `pending`: never processed, so it has no thumbnail and isn't listed.
 * - `ready`: has its thumbnail, so it's listed. Stays `ready` while it's reprocessed.
 * - `failed`: its first processing failed (see its job's `error`), so it isn't listed.
 */
export const PHOTOS_LIBRARY_ITEM_STATUSES = [
  'pending',
  'ready',
  'failed',
] as const;
export type PhotosLibraryItemStatus =
  (typeof PHOTOS_LIBRARY_ITEM_STATUSES)[number];

/** Which capture time source won, best first. */
export const PHOTOS_LIBRARY_TAKEN_AT_SOURCES = [
  /** The XMP sidecar uploaded with the file. */
  'sidecar',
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
export type PhotosLibraryTakenAtSource =
  (typeof PHOTOS_LIBRARY_TAKEN_AT_SOURCES)[number];

/**
 * - `thumb`: for the grid, fit within 512px. A video's is its poster frame.
 * - `display`: for the lightbox, fit within 2048px. A video's is its poster frame.
 * - `hover`: a short muted loop for videos and Live Photos.
 * - `preview`: a web-playable 1080p H.264 copy of a video.
 */
export const PHOTOS_LIBRARY_DERIVATIVE_KINDS = [
  'thumb',
  'display',
  'hover',
  'preview',
] as const;
export type PhotosLibraryDerivativeKind =
  (typeof PHOTOS_LIBRARY_DERIVATIVE_KINDS)[number];

export const PHOTOS_LIBRARY_JOB_STATES = ['queued', 'failed'] as const;
export type PhotosLibraryJobState = (typeof PHOTOS_LIBRARY_JOB_STATES)[number];

export const PHOTOS_LIBRARY_BACKUP_STATUSES = [
  'queued',
  'done',
  'failed',
] as const;
export type PhotosLibraryBackupStatus =
  (typeof PHOTOS_LIBRARY_BACKUP_STATUSES)[number];

/**
 * An upload from an app, from its first URL to what it became:
 * - `uploading`: the browser has URLs and is sending the file.
 * - `uploaded`: the browser says it's all there, and the service is checking and promoting it.
 * - `done`: it's `item_id` now, which is processed like any other item.
 * - `duplicate`: its album (or the uploader's library, without one) already had the file
 *   (`duplicate_of_item_id`), so it was dropped.
 * - `failed`: see `error`.
 * - `aborted`: the browser gave up on it, or it was never finished (`error` 'expired').
 */
export const PHOTOS_LIBRARY_UPLOAD_STATUSES = [
  'uploading',
  'uploaded',
  'done',
  'duplicate',
  'failed',
  'aborted',
] as const;
export type PhotosLibraryUploadStatus =
  (typeof PHOTOS_LIBRARY_UPLOAD_STATUSES)[number];

/**
 * Time-ordered UUID primary key defaulted to `<schema>.uuidv7()`. The schema's initial migration
 * defines `<schema>.uuidv7()` (see `photosLibraryBootstrapSql`) so it works on Postgres versions
 * before 18 as well.
 */
export const uuidv7Id = (schema: PgSchema, name = 'id') => {
  assertValidPgSchemaName(schema.schemaName);
  return uuid(name)
    .primaryKey()
    .default(sql.raw(`${schema.schemaName}.uuidv7()`));
};

export const createdAt = (name = 'created_at') =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const updatedAt = (name = 'updated_at') =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

function createPhotosLibraryEnums(schema: PgSchema) {
  return {
    itemKind: schema.enum('item_kind', PHOTOS_LIBRARY_ITEM_KINDS),
    itemStatus: schema.enum('item_status', PHOTOS_LIBRARY_ITEM_STATUSES),
    takenAtSource: schema.enum(
      'taken_at_source',
      PHOTOS_LIBRARY_TAKEN_AT_SOURCES,
    ),
    derivativeKind: schema.enum(
      'derivative_kind',
      PHOTOS_LIBRARY_DERIVATIVE_KINDS,
    ),
    jobState: schema.enum('job_state', PHOTOS_LIBRARY_JOB_STATES),
    backupStatus: schema.enum('backup_status', PHOTOS_LIBRARY_BACKUP_STATUSES),
    uploadStatus: schema.enum('upload_status', PHOTOS_LIBRARY_UPLOAD_STATUSES),
  };
}

type PhotosLibraryEnums = ReturnType<typeof createPhotosLibraryEnums>;

function baseAlbumsColumns(schema: PgSchema, itemsIdRef: () => AnyPgColumn) {
  return {
    id: uuidv7Id(schema),
    /** For URLs, e.g. "2022-06-12-graduation". Set once, so links survive title edits. */
    slug: text('slug').notNull(),
    /** A date it starts with ("2022-06-12 Graduation") is a capture time of last resort. */
    title: text('title').notNull(),
    /** Unset means the first ready item. */
    coverItemId: uuid('cover_item_id').references(itemsIdRef, {
      onDelete: 'set null',
    }),
    /** When the album happened, set by hand. Albums are sorted by it, or by `created_at` without. */
    happenedAt: timestamp('happened_at', { withTimezone: true }),
    createdAt: createdAt(),
    /**
     * When the album last changed: any edit to it, or one of its items being listed or unlisted
     * (becoming ready, or a ready one deleted or moved). Kept by triggers, so it can't be missed.
     */
    updatedAt: updatedAt(),
  };
}

function baseItemsColumns(
  schema: PgSchema,
  albumsIdRef: () => AnyPgColumn,
  enums: PhotosLibraryEnums,
) {
  return {
    id: uuidv7Id(schema),
    /**
     * Unused: `album_items` says which albums an item is in. Older rows still have it, and the
     * `items_mirror_album` trigger copies anything written to it there.
     */
    albumId: uuid('album_id').references(albumsIdRef, {
      onDelete: 'set null',
    }),
    /** For display and downloads, e.g. "IMG_5974.HEIC". */
    fileName: text('file_name').notNull(),
    kind: enums.itemKind('kind').notNull(),
    status: enums.itemStatus('status').notNull().default('pending'),
    /** Any key in any bucket: nothing reads meaning into it. */
    originalBucket: text('original_bucket').notNull(),
    originalKey: text('original_key').notNull(),
    originalEtag: text('original_etag').notNull(),
    originalSizeBytes: bigint('original_size_bytes', {
      mode: 'number',
    }).notNull(),
    /**
     * The original's CRC64NVME (base64), as S3 has it. With its size, it says which file this is:
     * someone has one item of each file, which uploading it again uses, and an album holds each file
     * once.
     */
    checksumCrc64nvme: text('checksum_crc64nvme').notNull(),
    /** A Live Photo's video. */
    motionBucket: text('motion_bucket'),
    motionKey: text('motion_key'),
    motionEtag: text('motion_etag'),
    motionSizeBytes: bigint('motion_size_bytes', { mode: 'number' }),
    // What the service read from the original. All optional: files lie.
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
    takenAtSource: enums.takenAtSource('taken_at_source').notNull(),
    /** As displayed (after rotation), from the display derivative once there is one. */
    width: integer('width'),
    height: integer('height'),
    /**
     * Whose item it is: an external user ID as text (no foreign key), unset for pre-upload folder
     * imports.
     */
    uploadedBy: text('uploaded_by'),
    createdAt: createdAt(),
  };
}

function baseAlbumItemsColumns(
  albumsIdRef: () => AnyPgColumn,
  itemsIdRef: () => AnyPgColumn,
) {
  return {
    albumId: uuid('album_id')
      .notNull()
      .references(albumsIdRef, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(itemsIdRef, { onDelete: 'cascade' }),
    addedAt: createdAt('added_at'),
  };
}

function baseDerivativesColumns(
  itemsIdRef: () => AnyPgColumn,
  enums: PhotosLibraryEnums,
) {
  return {
    itemId: uuid('item_id')
      .notNull()
      .references(itemsIdRef, { onDelete: 'cascade' }),
    kind: enums.derivativeKind('kind').notNull(),
    bucket: text('bucket').notNull(),
    key: text('key').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
  };
}

function baseItemJobsColumns(
  itemsIdRef: () => AnyPgColumn,
  enums: PhotosLibraryEnums,
) {
  return {
    itemId: uuid('item_id')
      .primaryKey()
      .references(itemsIdRef, { onDelete: 'cascade' }),
    /** Also the job's idempotency key in BullMQ. */
    token: uuid('token').notNull().unique(),
    state: enums.jobState('state').notNull().default('queued'),
    derivatives: enums.derivativeKind('derivatives').array().notNull(),
    error: text('error'),
    queuedAt: timestamp('queued_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  };
}

function baseItemBackupsColumns(enums: PhotosLibraryEnums) {
  return {
    /** No foreign key: a backup's record outlives its item, as the copy does. */
    itemId: uuid('item_id').primaryKey(),
    status: enums.backupStatus('status').notNull(),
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
  };
}

function basePendingDeletesColumns() {
  return {
    bucket: text('bucket').notNull(),
    key: text('key').notNull(),
    /**
     * For the original of an item deleted while its backup was queued: that item, whose backup
     * still has to read the object, so it's kept until the backup is done or failed.
     */
    backupItemId: uuid('backup_item_id'),
    createdAt: createdAt(),
  };
}

function baseUploadsColumns(
  schema: PgSchema,
  albumsIdRef: () => AnyPgColumn,
  itemsIdRef: () => AnyPgColumn,
  enums: PhotosLibraryEnums,
) {
  return {
    id: uuidv7Id(schema),
    /**
     * The album it's for, if it isn't just for the uploader's library. An upload still going when its
     * album is deleted ends up in the library.
     */
    albumId: uuid('album_id').references(albumsIdRef, {
      onDelete: 'set null',
    }),
    uploaderId: text('uploader_id').notNull(),
    /** Cleaned, for the item and its download. */
    fileName: text('file_name').notNull(),
    kind: enums.itemKind('kind').notNull(),
    /** From the file name's extension, not the browser. */
    contentType: text('content_type').notNull(),
    /** What the browser said, and what the upload's URLs are signed for. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** The file's last-modified time as the browser has it, a last resort for `taken_at`. */
    lastModified: timestamp('last_modified', { withTimezone: true }),
    /** When the XMP sidecar picked with the file says it was taken, the best clue for `taken_at`. */
    sidecarTakenAt: timestamp('sidecar_taken_at', { withTimezone: true }),
    incomingBucket: text('incoming_bucket').notNull(),
    incomingKey: text('incoming_key').notNull(),
    /** For a multipart upload, how many parts it has; null for a single PUT. */
    partCount: integer('part_count'),
    /** S3's ID for a multipart upload, once it's started. */
    s3UploadId: text('s3_upload_id'),
    /**
     * A Live Photo's video, sent with its still in one PUT to its own key in the incoming bucket.
     * The client pairs them by the ID Apple gave both, which promoting checks again.
     */
    motionFileName: text('motion_file_name'),
    motionSizeBytes: bigint('motion_size_bytes', { mode: 'number' }),
    /** The video's CRC64NVME (base64), which its PUT is signed with. */
    motionChecksumCrc64nvme: text('motion_checksum_crc64nvme'),
    motionIncomingKey: text('motion_incoming_key'),
    status: enums.uploadStatus('status').notNull().default('uploading'),
    itemId: uuid('item_id').references(itemsIdRef, { onDelete: 'set null' }),
    duplicateOfItemId: uuid('duplicate_of_item_id').references(itemsIdRef, {
      onDelete: 'set null',
    }),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  };
}

type BaseAlbumsColumns = ReturnType<typeof baseAlbumsColumns>;
type BaseItemsColumns = ReturnType<typeof baseItemsColumns>;
type BaseAlbumItemsColumns = ReturnType<typeof baseAlbumItemsColumns>;
type BaseDerivativesColumns = ReturnType<typeof baseDerivativesColumns>;
type BaseItemJobsColumns = ReturnType<typeof baseItemJobsColumns>;
type BaseItemBackupsColumns = ReturnType<typeof baseItemBackupsColumns>;
type BasePendingDeletesColumns = ReturnType<typeof basePendingDeletesColumns>;
type BaseUploadsColumns = ReturnType<typeof baseUploadsColumns>;

export type ExtraColumns = Record<string, PgColumnBuilderBase>;
export type EmptyColumns = Record<never, never>;

/**
 * Whether an insert can leave the column out: it's nullable, has a default (`.default()`,
 * `.defaultNow()`, `$defaultFn`, an identity), or is generated.
 */
type InsertSafe<TColumn> = TColumn extends { _: { notNull: true } }
  ? TColumn extends { _: { hasDefault: true } }
    ? true
    : TColumn extends { _: { generated: object } }
      ? true
      : false
  : true;

/**
 * Extra columns with every column an insert can leave out, and any other column this message, so
 * it fails to compile and says why. Shared stores insert into every core table without knowing
 * about a project's extra columns, so a NOT NULL column without a default would fail those inserts
 * at runtime.
 */
export type InsertSafeColumns<TColumns extends ExtraColumns> = {
  [K in keyof TColumns]: InsertSafe<TColumns[K]> extends true
    ? TColumns[K]
    : 'Extra columns must be nullable or have a default: shared stores insert without them';
};

/**
 * Optional per-table extension accepted by `createPhotosLibrarySchema`.
 *
 * Extra columns must be nullable or have a default (see `InsertSafeColumns`), so shared stores'
 * inserts work without knowing about them. This is checked when compiling, and again when the
 * schema is built.
 */
export type TableExtension<
  TTableName extends string,
  TBaseColumns extends ExtraColumns,
  TExtraColumns extends ExtraColumns = EmptyColumns,
> = {
  columns?: TExtraColumns & InsertSafeColumns<TExtraColumns>;
  extraConfig?: (
    table: BuildExtraConfigColumns<
      TTableName,
      TBaseColumns & NoInfer<TExtraColumns>,
      'pg'
    >,
  ) => PgTableExtraConfigValue[];
};

export type PhotosLibrarySchemaExtensions<
  TAlbumsExtra extends ExtraColumns = EmptyColumns,
  TItemsExtra extends ExtraColumns = EmptyColumns,
  TDerivativesExtra extends ExtraColumns = EmptyColumns,
  TItemJobsExtra extends ExtraColumns = EmptyColumns,
  TItemBackupsExtra extends ExtraColumns = EmptyColumns,
  TPendingDeletesExtra extends ExtraColumns = EmptyColumns,
  TUploadsExtra extends ExtraColumns = EmptyColumns,
> = {
  albums?: TableExtension<'albums', BaseAlbumsColumns, TAlbumsExtra>;
  items?: TableExtension<'items', BaseItemsColumns, TItemsExtra>;
  derivatives?: TableExtension<
    'derivatives',
    BaseDerivativesColumns,
    TDerivativesExtra
  >;
  itemJobs?: TableExtension<'item_jobs', BaseItemJobsColumns, TItemJobsExtra>;
  itemBackups?: TableExtension<
    'item_backups',
    BaseItemBackupsColumns,
    TItemBackupsExtra
  >;
  pendingDeletes?: TableExtension<
    'pending_deletes',
    BasePendingDeletesColumns,
    TPendingDeletesExtra
  >;
  uploads?: TableExtension<'uploads', BaseUploadsColumns, TUploadsExtra>;
};

type ExtendedTable<
  TSchemaName extends string,
  TTableName extends string,
  TBaseColumns extends ExtraColumns,
  TExtraColumns extends ExtraColumns,
> = PgTableWithColumns<{
  name: TTableName;
  schema: TSchemaName;
  columns: BuildColumns<TTableName, TBaseColumns & TExtraColumns, 'pg'>;
  dialect: 'pg';
}>;

/**
 * The complete set of enums and tables for a photos library schema.
 *
 * With no type arguments, represents the base photos library contract that shared stores can query
 * against; any schema produced by `createPhotosLibrarySchema` (with or without extra columns) is
 * assignable to `PhotosLibrarySchema`.
 */
export type PhotosLibrarySchema<
  TSchemaName extends string = string,
  TAlbumsExtra extends ExtraColumns = EmptyColumns,
  TItemsExtra extends ExtraColumns = EmptyColumns,
  TDerivativesExtra extends ExtraColumns = EmptyColumns,
  TItemJobsExtra extends ExtraColumns = EmptyColumns,
  TItemBackupsExtra extends ExtraColumns = EmptyColumns,
  TPendingDeletesExtra extends ExtraColumns = EmptyColumns,
  TUploadsExtra extends ExtraColumns = EmptyColumns,
> = PhotosLibraryEnums & {
  schema: PgSchema<TSchemaName>;
  albums: ExtendedTable<TSchemaName, 'albums', BaseAlbumsColumns, TAlbumsExtra>;
  items: ExtendedTable<TSchemaName, 'items', BaseItemsColumns, TItemsExtra>;
  albumItems: ExtendedTable<
    TSchemaName,
    'album_items',
    BaseAlbumItemsColumns,
    EmptyColumns
  >;
  derivatives: ExtendedTable<
    TSchemaName,
    'derivatives',
    BaseDerivativesColumns,
    TDerivativesExtra
  >;
  itemJobs: ExtendedTable<
    TSchemaName,
    'item_jobs',
    BaseItemJobsColumns,
    TItemJobsExtra
  >;
  itemBackups: ExtendedTable<
    TSchemaName,
    'item_backups',
    BaseItemBackupsColumns,
    TItemBackupsExtra
  >;
  pendingDeletes: ExtendedTable<
    TSchemaName,
    'pending_deletes',
    BasePendingDeletesColumns,
    TPendingDeletesExtra
  >;
  uploads: ExtendedTable<
    TSchemaName,
    'uploads',
    BaseUploadsColumns,
    TUploadsExtra
  >;
};

function mergeColumns<TBase extends ExtraColumns, TExtra extends ExtraColumns>(
  base: TBase,
  extra?: TExtra,
): TBase & TExtra;
function mergeColumns(base: ExtraColumns, extra?: ExtraColumns): ExtraColumns {
  return extra ? { ...base, ...extra } : base;
}

/** The parts of a column builder's runtime config that say whether an insert can leave it out. */
type InsertConfig = {
  notNull: boolean;
  hasDefault: boolean;
  generated?: unknown;
};

function isInsertConfig(value: unknown): value is InsertConfig {
  return (
    typeof value === 'object' &&
    value !== null &&
    'notNull' in value &&
    'hasDefault' in value
  );
}

/**
 * `InsertSafeColumns` again at runtime, for a schema the compiler couldn't check (a cast, or
 * JavaScript).
 */
export function assertInsertSafeExtensions(
  extensions: Record<string, { columns?: ExtraColumns } | undefined> = {},
): void {
  for (const [table, extension] of Object.entries(extensions)) {
    for (const [key, builder] of Object.entries(extension?.columns ?? {})) {
      // Drizzle keeps this on the builder, but types it as internal.
      const config: unknown = Reflect.get(builder, 'config');
      if (!isInsertConfig(config)) {
        throw new Error(`Extra column ${table}.${key} isn't a column builder`);
      }
      if (
        config.notNull &&
        !config.hasDefault &&
        config.generated === undefined
      ) {
        throw new Error(
          `Extra column ${table}.${key} is NOT NULL without a default, so shared stores' inserts into ${table} would fail. Make it nullable or give it a default.`,
        );
      }
    }
  }
}

/**
 * Instantiates the shared photos library Postgres schema (enums and core tables) inside `schema`,
 * wiring all cross-table foreign keys automatically and allowing optional per-table columns and
 * constraints/indexes via `extensions`.
 *
 * Consumers must destructure and top-level-export the returned enums and tables from their
 * `schema.ts` file so `drizzle-kit` picks them up.
 */
export function createPhotosLibrarySchema<
  TSchemaName extends string,
  TAlbumsExtra extends ExtraColumns = EmptyColumns,
  TItemsExtra extends ExtraColumns = EmptyColumns,
  TDerivativesExtra extends ExtraColumns = EmptyColumns,
  TItemJobsExtra extends ExtraColumns = EmptyColumns,
  TItemBackupsExtra extends ExtraColumns = EmptyColumns,
  TPendingDeletesExtra extends ExtraColumns = EmptyColumns,
  TUploadsExtra extends ExtraColumns = EmptyColumns,
>(
  schema: PgSchema<TSchemaName>,
  extensions?: PhotosLibrarySchemaExtensions<
    TAlbumsExtra,
    TItemsExtra,
    TDerivativesExtra,
    TItemJobsExtra,
    TItemBackupsExtra,
    TPendingDeletesExtra,
    TUploadsExtra
  >,
): PhotosLibrarySchema<
  TSchemaName,
  TAlbumsExtra,
  TItemsExtra,
  TDerivativesExtra,
  TItemJobsExtra,
  TItemBackupsExtra,
  TPendingDeletesExtra,
  TUploadsExtra
> {
  assertValidPgSchemaName(schema.schemaName);
  assertInsertSafeExtensions(extensions);
  const enums = createPhotosLibraryEnums(schema);

  const albums = schema.table(
    'albums',
    mergeColumns(
      baseAlbumsColumns(schema, (): AnyPgColumn => items.id),
      extensions?.albums?.columns,
    ),
    (table) => [
      unique('albums_slug_unique').on(table.slug),
      ...(extensions?.albums?.extraConfig?.(table) ?? []),
    ],
  );

  /**
   * A photo or video someone uploaded, in any number of albums (`album_items`). A Live Photo is one
   * photo with a `motion` video.
   */
  const items = schema.table(
    'items',
    mergeColumns(
      baseItemsColumns(schema, () => albums.id, enums),
      extensions?.items?.columns,
    ),
    (table) => [
      unique('items_album_id_checksum_size_unique').on(
        table.albumId,
        table.checksumCrc64nvme,
        table.originalSizeBytes,
      ),
      // Someone has one item of a file, whichever albums it's in. The uploader is last, so this also
      // finds a file whoever uploaded it.
      unique('items_checksum_size_uploaded_by_unique').on(
        table.checksumCrc64nvme,
        table.originalSizeBytes,
        table.uploadedBy,
      ),
      index('items_ready_album_id_taken_at_idx')
        .on(table.albumId, table.takenAt, table.id)
        .where(sql`${table.status} = 'ready'`),
      // Someone's library, by when things were taken.
      index('items_ready_uploaded_by_taken_at_idx')
        .on(table.uploadedBy, table.takenAt, table.id)
        .where(sql`${table.status} = 'ready'`),
      check(
        'items_motion_check',
        sql`num_nonnulls(${table.motionBucket}, ${table.motionKey}, ${table.motionEtag}, ${table.motionSizeBytes}) IN (0, 4)`,
      ),
      ...(extensions?.items?.extraConfig?.(table) ?? []),
    ],
  );

  /** Which albums each item is in. */
  const albumItems = schema.table(
    'album_items',
    baseAlbumItemsColumns(
      () => albums.id,
      () => items.id,
    ),
    (table) => [
      primaryKey({ columns: [table.albumId, table.itemId] }),
      // An item's albums, and deleting an item, which looks its rows up by it.
      index('album_items_item_id_idx').on(table.itemId),
    ],
  );

  /** A file generated from an item, in the derived bucket. */
  const derivatives = schema.table(
    'derivatives',
    mergeColumns(
      baseDerivativesColumns(() => items.id, enums),
      extensions?.derivatives?.columns,
    ),
    (table) => [
      primaryKey({ columns: [table.itemId, table.kind] }),
      ...(extensions?.derivatives?.extraConfig?.(table) ?? []),
    ],
  );

  /**
   * An item's latest processing job, until it completes. Its results only apply while its `token`
   * is the item's: queueing a new job (a reprocess) replaces the row and makes the old one's
   * results stale.
   */
  const itemJobs = schema.table(
    'item_jobs',
    mergeColumns(
      baseItemJobsColumns(() => items.id, enums),
      extensions?.itemJobs?.columns,
    ),
    (table) => [...(extensions?.itemJobs?.extraConfig?.(table) ?? [])],
  );

  /**
   * An item's original's copy in the backup store, made by backups-worker.
   * - `queued`: set with the item, before its backup is queued, so one that never got queued (or
   *   never reported back) can still be found and retried.
   * - `done`: the copy is there, checked end to end by its CRC64NVME.
   * - `failed`: every attempt failed (see `error`).
   *
   * The backup store keeps every copy, so a deleted item's row stays too: it says the file (by its
   * checksum and size) is backed up, and where.
   */
  const itemBackups = schema.table(
    'item_backups',
    mergeColumns(
      baseItemBackupsColumns(enums),
      extensions?.itemBackups?.columns,
    ),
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
      ...(extensions?.itemBackups?.extraConfig?.(table) ?? []),
    ],
  );

  /**
   * Objects to delete: a deleted item's files, and derivatives a newer job replaced, until the
   * service has deleted them. Put here in the transaction that deleted or replaced them, so a
   * delete that fails is retried.
   */
  const pendingDeletes = schema.table(
    'pending_deletes',
    mergeColumns(
      basePendingDeletesColumns(),
      extensions?.pendingDeletes?.columns,
    ),
    (table) => [
      primaryKey({ columns: [table.bucket, table.key] }),
      ...(extensions?.pendingDeletes?.extraConfig?.(table) ?? []),
    ],
  );

  /**
   * A file someone is adding to their library from the app, and to an album if it's for one. It goes into the incoming bucket first;
   * the service checks it, moves it into the originals bucket and makes it an item.
   */
  const uploads = schema.table(
    'uploads',
    mergeColumns(
      baseUploadsColumns(
        schema,
        () => albums.id,
        () => items.id,
        enums,
      ),
      extensions?.uploads?.columns,
    ),
    (table) => [
      // Promotion queue, and expiring abandoned uploads, oldest first.
      index('uploads_status_created_at_idx').on(table.status, table.createdAt),
      index('uploads_uploader_id_status_idx').on(
        table.uploaderId,
        table.status,
      ),
      // Deleting an item clears it from its uploads, which looks them up by these.
      index('uploads_item_id_idx').on(table.itemId),
      index('uploads_duplicate_of_item_id_idx').on(table.duplicateOfItemId),
      check(
        'uploads_motion_check',
        sql`num_nonnulls(${table.motionFileName}, ${table.motionSizeBytes}, ${table.motionChecksumCrc64nvme}, ${table.motionIncomingKey}) IN (0, 4)`,
      ),
      ...(extensions?.uploads?.extraConfig?.(table) ?? []),
    ],
  );

  return {
    schema,
    ...enums,
    albums,
    items,
    albumItems,
    derivatives,
    itemJobs,
    itemBackups,
    pendingDeletes,
    uploads,
  };
}
