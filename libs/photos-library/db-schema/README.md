# `@libs/photos-library-db-schema`

Shared Drizzle PostgreSQL schema factory for photos library projects. Defines the core enums, tables (`albums`, `items`, `album_items`, `derivatives`, `item_jobs`, `item_backups`, `pending_deletes`, `uploads`), column helpers, and bootstrap SQL (for `uuidv7()` and the triggers).

## How It Works

Each consuming project creates its own `pgSchema('<name>')` and instantiates the core tables via `createPhotosLibrarySchema(schema, extensions?)` inside its own `db-schema` package:

- All cross-table foreign keys (including the circular `albums.cover_item_id` ↔ `items.album_id` reference) and schema-scoped enums are wired automatically.
- `album_items` says which albums each item is in. The stores still read and write `items.album_id`; a trigger copies it to `album_items`.
- Per-table `extensions` (for every table but `album_items`) let a project add extra columns and indexes/constraints without modifying other consumers. Shared stores insert into every core table without knowing about extra columns, so each one must be nullable, have a default, or be generated. A NOT NULL column without a default fails to compile (`InsertSafeColumns`), and `createPhotosLibrarySchema` throws on one.
- Destructure and top-level-export the returned enums and tables from your `schema.ts` so `drizzle-kit` discovers them.
- Use `photosLibraryBootstrapSql('<name>')` to generate the `uuidv7()` function, and the triggers that keep `albums.updated_at` and `album_items` current, for a new schema's initial migration.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-db-schema`
- Lint: `pnpm nx lint photos-library-db-schema`
- Test: `pnpm nx test photos-library-db-schema`
