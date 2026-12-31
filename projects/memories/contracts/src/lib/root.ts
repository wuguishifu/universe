import {
  albumsRoutes,
  backupsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import { oc } from './contract';
import { albumItemsRoutes } from './routers/album-items.router';
import { ownAlbumsRoutes } from './routers/albums.router';
import {
  albumEntriesRoutes,
  collectionsRoutes,
} from './routers/collections.router';
import { libraryRoutes } from './routers/library.router';
import { membersRoutes } from './routers/members.router';

/**
 * The photos library's routes (`@libs/photos-library-contracts`), with memories' own: deleting an
 * album but not its items (`albums.delete`), who an album
 * is shared with (`albums.members`, `albums.addMember`, `albums.removeMember`), adding items to it,
 * deleting them, taking them out and moving them (`albums.addItems`, `albums.deleteItems`,
 * `albums.removeItems`, `albums.moveItems`), its named parts (`collections`, and `albums.entries` and `albums.entryItem` for
 * the album with each shown as one thing), and everything the caller uploaded, with their favorites
 * (`library`).
 *
 * `albums`, `collections`, `library`, `uploads`, `items.get` and `items.original` are called on behalf of a signed-in user with a `memories`
 * grant, who only sees the albums they own or were added to. `backups` and the rest of `items` are
 * admin routes, behind the service's API token. Live events come from `GET /api/events`, an event
 * stream the contract doesn't describe (see `MEMORIES_LIVE_TOPICS`).
 */
export const memoriesRootRouter = oc.prefix('/api').router({
  albums: oc.prefix('/albums').router({
    ...albumsRoutes,
    ...ownAlbumsRoutes,
    ...albumItemsRoutes,
    ...albumEntriesRoutes,
    ...membersRoutes,
  }),
  collections: oc.prefix('/collections').router(collectionsRoutes),
  items: oc.prefix('/items').router(itemsRoutes),
  library: oc.prefix('/library').router(libraryRoutes),
  uploads: oc.prefix('/uploads').router(uploadsRoutes),
  backups: oc.prefix('/backups').router(backupsRoutes),
});
