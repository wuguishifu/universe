import { z } from 'zod';

import { itemsRoutes } from '@libs/photos-library-contracts';

import { oc } from '../contract';

/** The library's item routes, and janktm's own. */
export const itemsRouter = oc.prefix('/items').router({
  ...itemsRoutes,
  legacy: oc
    .route({
      method: 'GET',
      path: '/legacy/{legacyId}',
      description:
        'Where an item from before the album moved off Convex is now, by its old ID, so old links can redirect. For a signed-in user.',
    })
    .input(z.object({ params: z.object({ legacyId: z.string().min(1) }) }))
    .output(z.object({ itemId: z.string(), albumSlug: z.string() }))
    .errors({ not_found: { status: 404 } }),
});
