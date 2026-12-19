// Compile-time checks, typechecked by `nx typecheck photos-library-db-schema`. Specs aren't (Node
// only strips their types), so anything that has to fail or pass compiling goes here. Nothing in
// this file runs.
import { and, cosineDistance, eq, inArray, sql } from 'drizzle-orm';
import {
  integer,
  jsonb,
  type PgDatabase,
  type PgQueryResultHKT,
  pgSchema,
  text,
  timestamp,
  vector,
} from 'drizzle-orm/pg-core';

import { createPhotosLibrarySchema, type PhotosLibrarySchema } from './schema';

type Db = PgDatabase<PgQueryResultHKT>;

const extended = createPhotosLibrarySchema(pgSchema('typetest_album'), {
  albums: {
    columns: {
      description: text('description'),
      visibility: text('visibility', { enum: ['private', 'shared'] })
        .notNull()
        .default('shared'),
    },
  },
  items: {
    columns: {
      embedding: vector('embedding', { dimensions: 768 }),
      exif: jsonb('exif').$type<Record<string, unknown>>(),
      faceCount: integer('face_count').notNull().default(0),
      embeddedAt: timestamp('embedded_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
      searchText: text('search_text')
        .notNull()
        .generatedAlwaysAs(sql`'generated'`),
      tag: text('tag')
        .notNull()
        .$defaultFn(() => 'untagged'),
    },
  },
  derivatives: { columns: { blurhash: text('blurhash') } },
});

// Any schema the factory makes, with or without extra columns, is a `PhotosLibrarySchema`: what
// shared stores take.
export const base: PhotosLibrarySchema = createPhotosLibrarySchema(
  pgSchema('typetest_base'),
);
export const extendedAsBase: PhotosLibrarySchema = extended;

// Extra columns are typed on the concrete schema.
export const extraColumns = (db: Db, query: number[]) =>
  db
    .select({
      description: extended.albums.description,
      distance: cosineDistance(extended.items.embedding, query),
    })
    .from(extended.items)
    .innerJoin(
      extended.albumItems,
      eq(extended.albumItems.itemId, extended.items.id),
    )
    .innerJoin(
      extended.albums,
      eq(extended.albums.id, extended.albumItems.albumId),
    );

// A row of an extended table is a base row, so project code can hand its rows to shared code.
export const extendedRowAsBase = (
  row: typeof extended.items.$inferSelect,
): PhotosLibrarySchema['items']['$inferSelect'] => row;

// Shared stores typed against the base schema can build the queries the stores need.
export const sharedQueries = (db: Db, s: PhotosLibrarySchema) => ({
  albumsWithStats: () => {
    const listed = sql`${s.items.status} = 'ready'`;
    const stats = db
      .select({
        albumId: s.albumItems.albumId,
        itemCount: sql<number>`count(*)::int`.as('item_count'),
        startAt: sql<Date | null>`min(${s.items.takenAt})`
          .mapWith(s.items.takenAt)
          .as('start_at'),
      })
      .from(s.items)
      .innerJoin(s.albumItems, eq(s.albumItems.itemId, s.items.id))
      .where(listed)
      .groupBy(s.albumItems.albumId)
      .as('stats');
    return db
      .select({ id: s.albums.id, itemCount: stats.itemCount })
      .from(s.albums)
      .leftJoin(stats, eq(stats.albumId, s.albums.id))
      .leftJoin(
        s.derivatives,
        and(
          eq(s.derivatives.itemId, s.albums.coverItemId),
          eq(s.derivatives.kind, 'thumb'),
        ),
      );
  },
  createAlbum: () =>
    db
      .insert(s.albums)
      .values({ slug: 'test', title: 'Test' })
      .onConflictDoNothing({ target: s.albums.slug })
      .returning({ id: s.albums.id }),
  createUpload: (
    values: Omit<
      PhotosLibrarySchema['uploads']['$inferInsert'],
      'id' | 'status'
    >,
  ) => db.insert(s.uploads).values(values).returning({ id: s.uploads.id }),
  completeItem: (itemId: string, token: string) =>
    db.transaction(async (tx) => {
      const [item] = await tx
        .select()
        .from(s.items)
        .where(eq(s.items.id, itemId))
        .for('update');
      if (!item) return;
      await tx
        .delete(s.itemJobs)
        .where(and(eq(s.itemJobs.itemId, itemId), eq(s.itemJobs.token, token)))
        .returning();
      const values = {
        bucket: 'derived',
        key: `${itemId}/thumb.jpg`,
        contentType: 'image/jpeg',
        sizeBytes: 1,
      };
      await tx
        .insert(s.derivatives)
        .values({ itemId, kind: 'thumb', ...values })
        .onConflictDoUpdate({
          target: [s.derivatives.itemId, s.derivatives.kind],
          set: values,
        });
      await tx
        .insert(s.pendingDeletes)
        .values([{ bucket: 'derived', key: 'old.jpg' }])
        .onConflictDoNothing();
      await tx
        .update(s.items)
        .set({ status: 'ready' })
        .where(eq(s.items.id, itemId));
    }),
  // The enum cast through the schema's own enum, never a hardcoded schema name.
  failItem: (itemId: string) =>
    db
      .update(s.items)
      .set({
        status: sql`case when ${s.items.status} = 'ready' then 'ready'::${s.itemStatus} else 'failed'::${s.itemStatus} end`,
      })
      .where(eq(s.items.id, itemId)),
  withJobs: (itemIds: string[]) =>
    db
      .select({ item: s.items, job: s.itemJobs, backup: s.itemBackups })
      .from(s.items)
      .leftJoin(s.itemJobs, eq(s.itemJobs.itemId, s.items.id))
      .leftJoin(s.itemBackups, eq(s.itemBackups.itemId, s.items.id))
      .where(inArray(s.items.id, itemIds)),
  invalidEnum: () =>
    db
      .update(s.items)
      // @ts-expect-error not an item status: the base schema's columns are fully typed
      .set({ status: 'deleted' }),
});

// Extra columns shared inserts can't fill (NOT NULL without a default) don't compile.
createPhotosLibrarySchema(pgSchema('typetest_unsafe_items'), {
  items: {
    columns: {
      // @ts-expect-error NOT NULL without a default
      required: text('required').notNull(),
    },
  },
});
createPhotosLibrarySchema(pgSchema('typetest_unsafe_uploads'), {
  uploads: {
    columns: {
      nullable: text('nullable'),
      // @ts-expect-error NOT NULL without a default, next to a safe column
      required: integer('required').notNull(),
    },
  },
});
createPhotosLibrarySchema(pgSchema('typetest_unsafe_jobs'), {
  itemJobs: {
    columns: {
      // @ts-expect-error a primary key is NOT NULL, and needs a default too
      extraId: text('extra_id').primaryKey(),
    },
  },
});
