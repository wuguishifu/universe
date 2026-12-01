import { c } from './contract';
import { backupsRouter } from './routers/backups.router';
import { itemsRouter } from './routers/items.router';

/** Admin routes, behind the service's API token. */
export const janktmRootRouter = c.router(
  {
    items: itemsRouter,
    backups: backupsRouter,
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
