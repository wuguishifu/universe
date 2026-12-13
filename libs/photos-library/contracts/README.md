# `@libs/photos-library-contracts`

The API every photos library shares: zod schemas for albums, items, uploads and jobs, the ts-rest
routes that serve them, and the library's live event topics.

## How It Works

- The routers (`albumsRoutes`, `itemsRoutes`, `uploadsRoutes`, `backupsRoutes`) have no path
  prefix. An app mounts them in its own contracts, and can add its own routes next to them:

  ```ts
  export const rootRouter = c.router(
    {
      albums: c.router(albumsRoutes, { pathPrefix: '/albums' }),
      items: c.router({ ...itemsRoutes, ...myItemRoutes }, { pathPrefix: '/items' }),
      uploads: c.router(uploadsRoutes, { pathPrefix: '/uploads' }),
      backups: c.router(backupsRoutes, { pathPrefix: '/backups' }),
    },
    { pathPrefix: '/api', strictStatusCodes: true },
  );
  ```

- `PHOTOS_LIBRARY_LIVE_TOPICS` are the topics a library's service publishes (see
  `@libs/live-events-core`). Live events stay in their service's process, so libraries don't share
  them.
- Item kinds and derivative kinds are written out again in
  [`@libs/photos-library-db-schema`](../db-schema/README.md), which only imports drizzle. They're
  compared when compiling janktm-service
  ([`store/db.ts`](../../../projects/janktm/service/src/store/db.ts)), which fails if they drift.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-contracts`
- Lint: `pnpm nx lint photos-library-contracts`
