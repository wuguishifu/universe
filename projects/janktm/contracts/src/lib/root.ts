import {
  albumsRoutes,
  backupsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import { c } from './contract';
import { itemsRouter } from './routers/items.router';
import { searchRouter } from './routers/search.router';

/**
 * The photos library's routes (`@libs/photos-library-contracts`), with janktm's own: `items.legacy`
 * and `search`.
 *
 * `albums`, `uploads`, `search` and `items.get`/`items.legacy` are called on behalf of a signed-in
 * user with a `janktm` grant. `backups` and the rest of `items` are admin routes, behind the
 * service's API token. Live events come from `GET /api/events`, a stream ts-rest can't describe
 * (see `JANKTM_LIVE_TOPICS`).
 */
export const janktmRootRouter = c.router(
  {
    albums: c.router(albumsRoutes, { pathPrefix: '/albums' }),
    items: itemsRouter,
    uploads: c.router(uploadsRoutes, { pathPrefix: '/uploads' }),
    backups: c.router(backupsRoutes, { pathPrefix: '/backups' }),
    search: searchRouter,
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
