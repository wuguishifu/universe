import {
  foreignKey,
  halfvec,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import {
  createdAt,
  createPhotosLibrarySchema,
  uuidv7Id,
} from '@libs/photos-library-db-schema';

/**
 * The memories photo library, owned by memories-service. Users live in Convex (Convex Auth), so a
 * user ID is a Convex user ID as text, with no foreign key.
 *
 * Triggers keep `albums.updated_at` current, and `memories.uuidv7()` generates IDs. They're only in
 * the migrations, because drizzle can't describe them (see `photosLibraryBootstrapSql`).
 */
export const memoriesPgSchema = pgSchema('memories');

export const memoriesSchema = createPhotosLibrarySchema(memoriesPgSchema);

// Top-level exports are required for drizzle-kit to discover enums and tables.
export const {
  itemKind,
  itemStatus,
  takenAtSource,
  derivativeKind,
  jobState,
  backupStatus,
  uploadStatus,
  albums,
  items,
  albumItems,
  derivatives,
  itemJobs,
  itemBackups,
  pendingDeletes,
  uploads,
} = memoriesSchema;

/**
 * - `owner`: made the album; can add and remove its members, take out any of its items, and delete it.
 * - `member`: can see the album, upload into it, edit it, and take out the items they uploaded.
 *
 * Either can only delete the items they uploaded.
 */
export const MEMORIES_ALBUM_ROLES = ['owner', 'member'] as const;
export type MemoriesAlbumRole = (typeof MEMORIES_ALBUM_ROLES)[number];
export const albumRole = memoriesPgSchema.enum(
  'album_role',
  MEMORIES_ALBUM_ROLES,
);

/** Who can see an album: its owner, and the people they've shared it with. */
export const albumMembers = memoriesPgSchema.table(
  'album_members',
  {
    albumId: uuid('album_id')
      .notNull()
      .references(() => albums.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    role: albumRole('role').notNull(),
    addedAt: createdAt('added_at'),
  },
  (table) => [
    primaryKey({ columns: [table.albumId, table.userId] }),
    // A user's albums, for every read the library makes on their behalf.
    index('album_members_user_id_idx').on(table.userId, table.albumId),
  ],
);

/**
 * A named part of an album, such as one evening's photos: an album inside an album, one level deep.
 * Whoever can see the album can see and change it.
 */
export const collections = memoriesPgSchema.table(
  'collections',
  {
    id: uuidv7Id(memoriesPgSchema),
    albumId: uuid('album_id')
      .notNull()
      .references(() => albums.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    // For `collection_items` to refer to. Also finds an album's collections.
    unique('collections_album_id_id_unique').on(table.albumId, table.id),
  ],
);

/**
 * Which of its album's collections each item is in, if any. The keys keep the rules: an item is in at
 * most one collection of an album, the collection is that album's, and an item that leaves the album
 * leaves its collection.
 */
export const collectionItems = memoriesPgSchema.table(
  'collection_items',
  {
    albumId: uuid('album_id').notNull(),
    itemId: uuid('item_id').notNull(),
    collectionId: uuid('collection_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.albumId, table.itemId] }),
    foreignKey({
      name: 'collection_items_album_item_fk',
      columns: [table.albumId, table.itemId],
      foreignColumns: [albumItems.albumId, albumItems.itemId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'collection_items_album_collection_fk',
      columns: [table.albumId, table.collectionId],
      foreignColumns: [collections.albumId, collections.id],
    }).onDelete('cascade'),
    index('collection_items_collection_id_idx').on(table.collectionId),
  ],
);

/**
 * The collection an upload is for, until it's an item in it. Without this row (its collection was
 * deleted, say) it only goes in the album.
 */
export const collectionUploads = memoriesPgSchema.table(
  'collection_uploads',
  {
    uploadId: uuid('upload_id')
      .primaryKey()
      .references(() => uploads.id, { onDelete: 'cascade' }),
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
  },
  (table) => [
    index('collection_uploads_collection_id_idx').on(table.collectionId),
  ],
);

/** The items in someone's own library that they marked as favorites. Only they see which. */
export const favorites = memoriesPgSchema.table(
  'favorites',
  {
    userId: text('user_id').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.itemId] }),
    // For deleting an item, which takes these with it.
    index('favorites_item_id_idx').on(table.itemId),
  ],
);

/**
 * Every item_embeddings vector has this many dimensions: the image embeddings worker's model at its
 * full size. Its vectors share a space with the text queries that search them.
 */
export const MEMORIES_ITEM_EMBEDDING_DIMENSIONS = 2048;

/**
 * An item's vector from the image embeddings worker, one per item per model, so a new model's
 * vectors can be filled in next to the old ones before searches move over.
 */
export const itemEmbeddings = memoriesPgSchema.table(
  'item_embeddings',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    /** As the image embeddings worker reports it (name, version and pixel limit). */
    model: text('model').notNull(),
    /** The key of the derivative that was embedded; another key means it's stale. */
    inputKey: text('input_key').notNull(),
    embedding: halfvec('embedding', {
      dimensions: MEMORIES_ITEM_EMBEDDING_DIMENSIONS,
    }).notNull(),
    /** Visual tokens the model read. */
    tokens: integer('tokens').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.itemId, table.model] }),
    index('item_embeddings_embedding_idx').using(
      'hnsw',
      table.embedding.op('halfvec_cosine_ops'),
    ),
  ],
);
