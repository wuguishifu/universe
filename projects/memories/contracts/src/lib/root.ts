import {
  albumsRoutes,
  backupsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import { c } from './contract';
import { albumItemsRoutes } from './routers/album-items.router';
import { membersRoutes } from './routers/members.router';

/**
 * The photos library's routes (`@libs/photos-library-contracts`), with memories' own: who an album
 * is shared with (`albums.members`, `albums.addMember`, `albums.removeMember`), and deleting its
 * items, taking them out and moving them (`albums.deleteItems`, `albums.removeItems`,
 * `albums.moveItems`).
 *
 * `albums`, `uploads` and `items.get` are called on behalf of a signed-in user with a `memories`
 * grant, who only sees the albums they own or were added to. `backups` and the rest of `items` are
 * admin routes, behind the service's API token. Live events come from `GET /api/events`, a stream
 * ts-rest can't describe (see `MEMORIES_LIVE_TOPICS`).
 */
export const memoriesRootRouter = c.router(
  {
    albums: c.router(
      { ...albumsRoutes, ...albumItemsRoutes, ...membersRoutes },
      { pathPrefix: '/albums' },
    ),
    items: c.router(itemsRoutes, { pathPrefix: '/items' }),
    uploads: c.router(uploadsRoutes, { pathPrefix: '/uploads' }),
    backups: c.router(backupsRoutes, { pathPrefix: '/backups' }),
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
