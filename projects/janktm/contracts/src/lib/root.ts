import { c } from './contract';
import { albumsRouter } from './routers/albums.router';
import { backupsRouter } from './routers/backups.router';
import { itemsRouter } from './routers/items.router';
import { searchRouter } from './routers/search.router';
import { uploadsRouter } from './routers/uploads.router';

/**
 * `albums`, `uploads`, `search` and `items.get`/`items.legacy` are called on behalf of a signed-in
 * user with a `janktm` grant. `backups` and the rest of `items` are admin routes, behind the
 * service's API token. Live events come from `GET /api/events`, a stream ts-rest can't describe
 * (see `JANKTM_LIVE_TOPICS`).
 */
export const janktmRootRouter = c.router(
  {
    albums: albumsRouter,
    items: itemsRouter,
    uploads: uploadsRouter,
    backups: backupsRouter,
    search: searchRouter,
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
