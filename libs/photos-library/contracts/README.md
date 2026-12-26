# `@libs/photos-library-contracts`

The API every photos library shares: zod schemas for albums, items, uploads and jobs, the oRPC
routes that serve them, and the library's live event topics.

## How It Works

- The routers (`albumsRoutes`, `itemsRoutes`, `uploadsRoutes`, `backupsRoutes`) have no path
  prefix. An app mounts them in its own contracts, and can add its own routes next to them:

  ```ts
  export const rootRouter = oc.prefix('/api').router({
    albums: oc.prefix('/albums').router(albumsRoutes),
    items: oc.prefix('/items').router({ ...itemsRoutes, ...myItemRoutes }),
    uploads: oc.prefix('/uploads').router(uploadsRoutes),
    backups: oc.prefix('/backups').router(backupsRoutes),
  });
  ```

- `PHOTOS_LIBRARY_LIVE_TOPICS` are the topics a library's service publishes (see
  `@libs/live-events-core`). Live events stay in their service's process, so libraries don't share
  them.
- Item kinds and derivative kinds are written out again in
  [`@libs/photos-library-db-schema`](../db-schema/README.md), which only imports drizzle. They're
  compared when compiling [`@libs/photos-library-core`](../core/src/lib/store/db.ts), which fails if
  they drift.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-contracts`
- Lint: `pnpm nx lint photos-library-contracts`
