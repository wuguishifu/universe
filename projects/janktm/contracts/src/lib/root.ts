import {
  albumsRoutes,
  backupsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import { oc } from './contract';
import { itemsRouter } from './routers/items.router';
import { searchRouter } from './routers/search.router';

/**
 * The photos library's routes (`@libs/photos-library-contracts`), with janktm's own: `items.legacy`
 * and `search`.
 *
 * `albums`, `uploads`, `search` and `items.get`/`items.original`/`items.legacy` are called on behalf of a signed-in
 * user with a `janktm` grant. `backups` and the rest of `items` are admin routes, behind the
 * service's API token. Live events come from `GET /api/events`, an event stream the
 * contract doesn't describe (see `JANKTM_LIVE_TOPICS`).
 */
export const janktmRootRouter = oc.prefix('/api').router({
  albums: oc.prefix('/albums').router(albumsRoutes),
  items: itemsRouter,
  uploads: oc.prefix('/uploads').router(uploadsRoutes),
  backups: oc.prefix('/backups').router(backupsRoutes),
  search: searchRouter,
});
