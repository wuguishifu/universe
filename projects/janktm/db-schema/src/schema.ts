import { sql } from 'drizzle-orm';
import { pgSchema, text, uniqueIndex } from 'drizzle-orm/pg-core';

import {
  createPhotosLibrarySchema,
  PHOTOS_LIBRARY_BACKUP_STATUSES,
  PHOTOS_LIBRARY_DERIVATIVE_KINDS,
  PHOTOS_LIBRARY_ITEM_KINDS,
  PHOTOS_LIBRARY_ITEM_STATUSES,
  PHOTOS_LIBRARY_JOB_STATES,
  PHOTOS_LIBRARY_TAKEN_AT_SOURCES,
  PHOTOS_LIBRARY_UPLOAD_STATUSES,
} from '@libs/photos-library-db-schema';

/**
 * The janktm photo album, owned by janktm-service. Users live in Convex (Convex Auth), so a user
 * ID is a Convex user ID as text, with no foreign key. Enum values match the zod enums in
 * `@projects/janktm-contracts`.
 *
 * Triggers keep `albums.updated_at` current and `album_items` matching `items.album_id`, and
 * `janktm_album.uuidv7()` generates IDs. They're only in the migrations, because drizzle can't
 * describe them (see `photosLibraryBootstrapSql`).
 */
export const albumPgSchema = pgSchema('janktm_album');

/** The Convex ID a row had before it moved here, so old links can be redirected. */
const legacyId = () => text('legacy_id');

export const janktmAlbumSchema = createPhotosLibrarySchema(albumPgSchema, {
  albums: {
    columns: {
      legacyId: legacyId(),
    },
    extraConfig: (table) => [
      uniqueIndex('albums_legacy_id_idx')
        .on(table.legacyId)
        .where(sql`${table.legacyId} IS NOT NULL`),
    ],
  },
  items: {
    columns: {
      legacyId: legacyId(),
    },
    extraConfig: (table) => [
      uniqueIndex('items_legacy_id_idx')
        .on(table.legacyId)
        .where(sql`${table.legacyId} IS NOT NULL`),
    ],
  },
});

// Top-level exports are required for drizzle-kit to discover enums and tables.
export const {
  itemKind: albumItemKind,
  itemStatus: albumItemStatus,
  takenAtSource: albumTakenAtSource,
  derivativeKind: albumDerivativeKind,
  jobState: albumJobState,
  backupStatus: albumBackupStatus,
  uploadStatus: albumUploadStatus,
  albums,
  items,
  albumItems,
  derivatives,
  itemJobs,
  itemBackups,
  pendingDeletes,
  uploads,
} = janktmAlbumSchema;

export {
  PHOTOS_LIBRARY_BACKUP_STATUSES as ALBUM_BACKUP_STATUSES,
  PHOTOS_LIBRARY_DERIVATIVE_KINDS as ALBUM_DERIVATIVE_KINDS,
  PHOTOS_LIBRARY_ITEM_KINDS as ALBUM_ITEM_KINDS,
  PHOTOS_LIBRARY_ITEM_STATUSES as ALBUM_ITEM_STATUSES,
  PHOTOS_LIBRARY_JOB_STATES as ALBUM_JOB_STATES,
  PHOTOS_LIBRARY_TAKEN_AT_SOURCES as ALBUM_TAKEN_AT_SOURCES,
  PHOTOS_LIBRARY_UPLOAD_STATUSES as ALBUM_UPLOAD_STATUSES,
};
