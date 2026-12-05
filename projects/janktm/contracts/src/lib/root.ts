import { c } from './contract';
import { backupsRouter } from './routers/backups.router';
import { itemsRouter } from './routers/items.router';
import { searchRouter } from './routers/search.router';

/**
 * `items` and `backups` are admin routes, behind the service's API token. `search` is called on
 * behalf of a signed-in user (see search.router.ts).
 */
export const janktmRootRouter = c.router(
  {
    items: itemsRouter,
    backups: backupsRouter,
    search: searchRouter,
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
