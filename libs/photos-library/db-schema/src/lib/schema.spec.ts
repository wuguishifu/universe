// Run with `nx test photos-library-db-schema` (Node's built-in test runner; Node strips the types).
import { sql } from 'drizzle-orm';
import {
  getTableConfig,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { photosLibraryBootstrapSql } from './bootstrap-sql.ts';
import {
  assertInsertSafeExtensions,
  assertValidPgSchemaName,
  createdAt,
  createPhotosLibrarySchema,
  uuidv7Id,
} from './schema.ts';

describe('createPhotosLibrarySchema', () => {
  it('builds the base schema with all enums, tables, and cross-table FKs', () => {
    const familyPg = pgSchema('family_album');
    const family = createPhotosLibrarySchema(familyPg);

    assert.equal(family.schema.schemaName, 'family_album');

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
    // Deleting an album leaves its items, and its uploads.
    assert.equal(itemsConfig.foreignKeys[0]?.onDelete, 'set null');
    assert.equal(
      itemsConfig.foreignKeys[0]?.reference().foreignTable,
      family.albums,
    );
    assert.equal(itemsConfig.indexes.length, 2);
    // Someone has one item of a file.
    assert.deepEqual(
      itemsConfig.uniqueConstraints
        .find(({ name }) => name === 'items_checksum_size_uploaded_by_unique')
        ?.columns.map((c) => c.name),
      ['checksum_crc64nvme', 'original_size_bytes', 'uploaded_by'],
    );
    assert.equal(itemsConfig.checks.length, 1);

    const albumItemsConfig = getTableConfig(family.albumItems);
    assert.equal(albumItemsConfig.name, 'album_items');
    assert.deepEqual(
      albumItemsConfig.primaryKeys[0]?.columns.map((c) => c.name),
      ['album_id', 'item_id'],
    );
    assert.deepEqual(
      albumItemsConfig.foreignKeys.map((key) => [
        key.reference().foreignTable,
        key.onDelete,
      ]),
      [
        [family.albums, 'cascade'],
        [family.items, 'cascade'],
      ],
    );
    assert.equal(albumItemsConfig.indexes.length, 1);

    const derivativesConfig = getTableConfig(family.derivatives);
    assert.equal(derivativesConfig.primaryKeys.length, 1);
    assert.equal(derivativesConfig.foreignKeys[0]?.onDelete, 'cascade');

    const itemJobsConfig = getTableConfig(family.itemJobs);
    assert.equal(itemJobsConfig.foreignKeys[0]?.onDelete, 'cascade');

    const itemBackupsConfig = getTableConfig(family.itemBackups);
    // A backup's record outlives its item.
    assert.equal(itemBackupsConfig.foreignKeys.length, 0);
    assert.equal(itemBackupsConfig.indexes.length, 1);
    assert.equal(itemBackupsConfig.checks.length, 1);

    const pendingDeletesConfig = getTableConfig(family.pendingDeletes);
    assert.equal(pendingDeletesConfig.primaryKeys.length, 1);

    const uploadsConfig = getTableConfig(family.uploads);
    assert.equal(uploadsConfig.foreignKeys.length, 3);
    assert.ok(
      uploadsConfig.foreignKeys.every(
        ({ onDelete }) => onDelete === 'set null',
      ),
    );
    assert.equal(uploadsConfig.indexes.length, 4);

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

    assert.equal(custom.schema.schemaName, 'custom_album');

    const albumsConfig = getTableConfig(custom.albums);
    assert.ok(albumsConfig.columns.some((c) => c.name === 'legacy_id'));
    assert.ok(albumsConfig.columns.some((c) => c.name === 'description'));
    assert.equal(albumsConfig.indexes.length, 1);
    assert.equal(albumsConfig.indexes[0]?.config.name, 'albums_legacy_id_idx');

    const itemsConfig = getTableConfig(custom.items);
    assert.ok(itemsConfig.columns.some((c) => c.name === 'legacy_id'));
    assert.equal(itemsConfig.indexes.length, 3);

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
  });

  it('rejects extra columns shared inserts would leave out but must fill', () => {
    // Neither compiles (see schema.typetest.ts): this is for a schema the compiler couldn't check.
    assert.throws(
      () =>
        createPhotosLibrarySchema(pgSchema('unsafe_items'), {
          items: {
            // @ts-expect-error NOT NULL without a default
            columns: { required: text('required').notNull() },
          },
        }),
      /items\.required is NOT NULL without a default/,
    );
    assert.throws(
      () =>
        assertInsertSafeExtensions({
          itemJobs: { columns: { extraId: text('extra_id').primaryKey() } },
        }),
      /itemJobs\.extraId is NOT NULL without a default/,
    );
  });

  it('accepts extra columns that are nullable, defaulted or generated', () => {
    const safe = createPhotosLibrarySchema(pgSchema('safe_album'), {
      items: {
        columns: {
          caption: text('caption'),
          faceCount: integer('face_count').notNull().default(0),
          embeddedAt: timestamp('embedded_at').notNull().defaultNow(),
          tag: text('tag')
            .notNull()
            .$defaultFn(() => 'untagged'),
          searchText: text('search_text')
            .notNull()
            .generatedAlwaysAs(sql`'generated'`),
        },
      },
    });
    assert.ok(
      getTableConfig(safe.items).columns.some((c) => c.name === 'search_text'),
    );
  });

  it('rejects invalid Postgres schema identifiers', () => {
    for (const invalid of [
      '',
      '1bad',
      'BadCase',
      'has-dash',
      'a; drop table x',
    ]) {
      assert.throws(() => assertValidPgSchemaName(invalid));
      assert.throws(() => createPhotosLibrarySchema(pgSchema(invalid)));
      assert.throws(() => photosLibraryBootstrapSql(invalid));
    }
  });
});

describe('photosLibraryBootstrapSql', () => {
  it('emits uuidv7 function and updated_at triggers scoped to the schema', () => {
    const { uuidv7Sql, triggersSql } =
      photosLibraryBootstrapSql('family_album');
    assert.match(uuidv7Sql, /CREATE FUNCTION "family_album"\."uuidv7"\(\)/);
    assert.match(
      triggersSql,
      /CREATE FUNCTION "family_album"\."touch_album"\(\)/,
    );
    assert.match(
      triggersSql,
      /CREATE TRIGGER "albums_touch" BEFORE UPDATE ON "family_album"\."albums"/,
    );
    assert.match(
      triggersSql,
      /CREATE TRIGGER "items_touch_albums" BEFORE UPDATE OF status OR DELETE\nON "family_album"\."items"/,
    );
    assert.match(
      triggersSql,
      /CREATE TRIGGER "album_items_added" AFTER INSERT ON "family_album"\."album_items"/,
    );
    assert.match(
      triggersSql,
      /CREATE TRIGGER "album_items_removed" AFTER DELETE ON "family_album"\."album_items"/,
    );
    assert.match(
      triggersSql,
      /CREATE FUNCTION "family_album"\."mirror_album_of_item"\(\)/,
    );
    assert.match(
      triggersSql,
      /CREATE TRIGGER "items_mirror_album" AFTER INSERT OR UPDATE OF album_id\nON "family_album"\."items"/,
    );
  });
});
