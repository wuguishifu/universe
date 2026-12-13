// Run with `nx test photos-library-db-schema` (Node's built-in test runner; Node strips the types).
import { eq, sql } from 'drizzle-orm';
import {
  getTableConfig,
  type PgDatabase,
  type PgQueryResultHKT,
  pgSchema,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { photosLibraryBootstrapSql } from './bootstrap-sql.ts';
import {
  assertValidPgSchemaName,
  createdAt,
  createPhotosLibrarySchema,
  type PhotosLibrarySchema,
  uuidv7Id,
} from './schema.ts';

describe('createPhotosLibrarySchema', () => {
  it('builds the base schema with all enums, tables, and cross-table FKs', () => {
    const familyPg = pgSchema('family_album');
    const family = createPhotosLibrarySchema(familyPg);

    // Compile-time check: base schema is assignable to PhotosLibrarySchema.
    const asBase: PhotosLibrarySchema = family;
    assert.equal(asBase.schema.schemaName, 'family_album');

    const albumsConfig = getTableConfig(family.albums);
    assert.equal(albumsConfig.schema, 'family_album');
    assert.equal(albumsConfig.name, 'albums');
    assert.deepEqual(
      albumsConfig.columns.map((c) => c.name),
      [
        'id',
        'slug',
        'title',
        'cover_item_id',
        'happened_at',
        'created_at',
        'updated_at',
      ],
    );
    assert.equal(albumsConfig.foreignKeys.length, 1);
    assert.equal(albumsConfig.foreignKeys[0]?.onDelete, 'set null');
    assert.equal(
      albumsConfig.foreignKeys[0]?.reference().foreignTable,
      family.items,
    );
    assert.equal(albumsConfig.uniqueConstraints.length, 1);
    assert.equal(albumsConfig.uniqueConstraints[0]?.name, 'albums_slug_unique');

    const itemsConfig = getTableConfig(family.items);
    assert.equal(itemsConfig.schema, 'family_album');
    assert.equal(itemsConfig.name, 'items');
    assert.equal(itemsConfig.foreignKeys.length, 1);
    assert.equal(
      itemsConfig.foreignKeys[0]?.reference().foreignTable,
      family.albums,
    );
    assert.equal(itemsConfig.indexes.length, 1);
    assert.equal(itemsConfig.checks.length, 1);

    const derivativesConfig = getTableConfig(family.derivatives);
    assert.equal(derivativesConfig.primaryKeys.length, 1);
    assert.equal(derivativesConfig.foreignKeys[0]?.onDelete, 'cascade');

    const itemJobsConfig = getTableConfig(family.itemJobs);
    assert.equal(itemJobsConfig.foreignKeys[0]?.onDelete, 'cascade');

    const itemBackupsConfig = getTableConfig(family.itemBackups);
    assert.equal(itemBackupsConfig.foreignKeys[0]?.onDelete, 'cascade');
    assert.equal(itemBackupsConfig.indexes.length, 1);
    assert.equal(itemBackupsConfig.checks.length, 1);

    const pendingDeletesConfig = getTableConfig(family.pendingDeletes);
    assert.equal(pendingDeletesConfig.primaryKeys.length, 1);

    const uploadsConfig = getTableConfig(family.uploads);
    assert.equal(uploadsConfig.foreignKeys.length, 3);
    assert.equal(uploadsConfig.indexes.length, 2);

    assert.equal(family.itemKind.schema, 'family_album');
    assert.equal(family.itemStatus.schema, 'family_album');
    assert.equal(family.takenAtSource.schema, 'family_album');
    assert.equal(family.derivativeKind.schema, 'family_album');
    assert.equal(family.jobState.schema, 'family_album');
    assert.equal(family.backupStatus.schema, 'family_album');
    assert.equal(family.uploadStatus.schema, 'family_album');
  });

  it('supports per-table extra columns, extra indexes, and consumer-defined extra tables', () => {
    const customPg = pgSchema('custom_album');
    const custom = createPhotosLibrarySchema(customPg, {
      albums: {
        columns: {
          legacyId: text('legacy_id'),
          description: text('description'),
        },
        extraConfig: (table) => [
          uniqueIndex('albums_legacy_id_idx')
            .on(table.legacyId)
            .where(sql`${table.legacyId} IS NOT NULL`),
        ],
      },
      items: {
        columns: {
          legacyId: text('legacy_id'),
        },
        extraConfig: (table) => [
          uniqueIndex('items_legacy_id_idx')
            .on(table.legacyId)
            .where(sql`${table.legacyId} IS NOT NULL`),
        ],
      },
    });

    // Compile-time check: extended schema is assignable to PhotosLibrarySchema, and extra columns
    // are strongly typed on the concrete schema.
    const asBase: PhotosLibrarySchema = custom;
    assert.equal(asBase.schema.schemaName, 'custom_album');

    type AlbumSelect = typeof custom.albums.$inferSelect;
    const checkSelect: Pick<AlbumSelect, 'id' | 'slug' | 'legacyId' | 'description'> = {
      id: 'id',
      slug: 'slug',
      legacyId: null,
      description: null,
    };
    assert.equal(checkSelect.slug, 'slug');

    const albumsConfig = getTableConfig(custom.albums);
    assert.ok(albumsConfig.columns.some((c) => c.name === 'legacy_id'));
    assert.ok(albumsConfig.columns.some((c) => c.name === 'description'));
    assert.equal(albumsConfig.indexes.length, 1);
    assert.equal(albumsConfig.indexes[0]?.config.name, 'albums_legacy_id_idx');

    const itemsConfig = getTableConfig(custom.items);
    assert.ok(itemsConfig.columns.some((c) => c.name === 'legacy_id'));
    assert.equal(itemsConfig.indexes.length, 2);

    // Extra consumer table referencing core tables and using shared helpers.
    const comments = customPg.table('comments', {
      id: uuidv7Id(customPg),
      itemId: uuid('item_id')
        .notNull()
        .references(() => custom.items.id, { onDelete: 'cascade' }),
      body: text('body').notNull(),
      createdAt: createdAt(),
    });
    const commentsConfig = getTableConfig(comments);
    assert.equal(commentsConfig.schema, 'custom_album');
    assert.equal(
      commentsConfig.foreignKeys[0]?.reference().foreignTable,
      custom.items,
    );

    // Compile-time check: a shared store typed against `PhotosLibrarySchema` can build Drizzle
    // queries (select, insert, update, join) and accept both base and extended schemas.
    const buildSharedQueries = (
      db: PgDatabase<PgQueryResultHKT>,
      s: PhotosLibrarySchema,
    ) => ({
      listAlbums: () => db.select().from(s.albums),
      createAlbum: () =>
        db
          .insert(s.albums)
          .values({ slug: 'test', title: 'Test', happenedAt: null })
          .returning({ id: s.albums.id }),
      markReady: (itemId: string) =>
        db
          .update(s.items)
          .set({ status: 'ready' })
          .where(eq(s.items.id, itemId)),
      itemsWithDerivatives: (albumId: string) =>
        db
          .select({ item: s.items, derivative: s.derivatives })
          .from(s.items)
          .leftJoin(s.derivatives, eq(s.derivatives.itemId, s.items.id))
          .where(eq(s.items.albumId, albumId)),
    });
    assert.equal(typeof buildSharedQueries, 'function');
  });

  it('rejects invalid Postgres schema identifiers', () => {
    for (const invalid of ['', '1bad', 'BadCase', 'has-dash', 'a; drop table x']) {
      assert.throws(() => assertValidPgSchemaName(invalid));
      assert.throws(() => createPhotosLibrarySchema(pgSchema(invalid)));
      assert.throws(() => photosLibraryBootstrapSql(invalid));
    }
  });
});

describe('photosLibraryBootstrapSql', () => {
  it('emits uuidv7 function and updated_at triggers scoped to the schema', () => {
    const { uuidv7Sql, triggersSql } = photosLibraryBootstrapSql('family_album');
    assert.match(uuidv7Sql, /CREATE FUNCTION "family_album"\."uuidv7"\(\)/);
    assert.match(triggersSql, /CREATE FUNCTION "family_album"\."touch_album"\(\)/);
    assert.match(
      triggersSql,
      /CREATE TRIGGER "albums_touch" BEFORE UPDATE ON "family_album"\."albums"/,
    );
    assert.match(
      triggersSql,
      /CREATE FUNCTION "family_album"\."touch_album_of_item"\(\)/,
    );
    assert.match(
      triggersSql,
      /CREATE TRIGGER "items_touch_album" AFTER INSERT OR DELETE OR UPDATE OF status, album_id\nON "family_album"\."items"/,
    );
  });
});
