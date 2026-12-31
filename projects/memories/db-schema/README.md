# `@projects/memories-db-schema`

The `memories` Postgres schema: the photos library's tables
([`@libs/photos-library-db-schema`](../../../libs/photos-library/db-schema/README.md)), plus
`album_members` (who each album is shared with), `collections`, `collection_items` and
`collection_uploads` (an album's named parts, and the uploads going into them), `favorites` (the items in someone's own
library that they marked), and `item_embeddings` (an item's vector from the image embeddings worker, one
per item per model). Migrations are generated with the rest in `postgres-utils`.

## Commands

- Typecheck: `pnpm nx typecheck memories-db-schema`
- Lint: `pnpm nx lint memories-db-schema`
