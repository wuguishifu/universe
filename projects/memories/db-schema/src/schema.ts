import {
  halfvec,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import {
  createdAt,
  createPhotosLibrarySchema,
  updatedAt,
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
 * A chat worth keeping: screenshots of it in order, and photos or videos around it. Only its owner
 * sees it, and it only has items they uploaded.
 */
export const threads = memoriesPgSchema.table(
  'threads',
  {
    id: uuidv7Id(memoriesPgSchema),
    /** A Convex user ID. */
    ownerId: text('owner_id').notNull(),
    title: text('title'),
    note: text('note').notNull().default(''),
    /** Who's in the chat, as the owner calls them. */
    people: text('people').array().notNull().default([]),
    /** When it happened, set by hand. Unset means when its first screenshot was taken. */
    happenedAt: timestamp('happened_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('threads_owner_id_idx').on(table.ownerId)],
);

/**
 * - `screenshot`: part of the chat itself, read in order.
 * - `context`: a photo or video around it.
 */
export const MEMORIES_THREAD_ITEM_ROLES = ['screenshot', 'context'] as const;
export type MemoriesThreadItemRole =
  (typeof MEMORIES_THREAD_ITEM_ROLES)[number];
export const threadItemRole = memoriesPgSchema.enum(
  'thread_item_role',
  MEMORIES_THREAD_ITEM_ROLES,
);

/** What's in each thread. An item can be in any number of them, and of albums. */
export const threadItems = memoriesPgSchema.table(
  'thread_items',
  {
    threadId: uuid('thread_id')
      .notNull()
      .references(() => threads.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    role: threadItemRole('role').notNull(),
    /** Its place among the thread's items with its role. Can have gaps. */
    position: integer('position').notNull(),
    addedAt: createdAt('added_at'),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.itemId] }),
    // An item's threads, and deleting an item, which looks its rows up by it.
    index('thread_items_item_id_idx').on(table.itemId),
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
