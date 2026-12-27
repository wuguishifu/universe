import { z } from 'zod';

import { oc } from '../contract';

/** Changing an album itself, beyond what the photos library's own routes do. */
export const ownAlbumsRoutes = {
  delete: oc
    .route({
      method: 'DELETE',
      path: '/{albumId}',
      successStatus: 204,
      description:
        "Deletes the album, for everyone it's shared with, and none of its items: they stay in any other albums and threads, and in their uploader's library. Only its owner can (`not_owner`). `not_found` for an album the caller can't see.",
    })
    .input(z.object({ params: z.object({ albumId: z.string() }) }))
    .output(z.void())
    .errors({ not_owner: { status: 403 }, not_found: { status: 404 } }),
};
