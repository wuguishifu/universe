import { z } from 'zod';

import { albumErrorSchema, itemsRoutes } from '@libs/photos-library-contracts';

import { c } from '../contract';

/** The library's item routes, and janktm's own. */
export const itemsRouter = c.router(
  {
    ...itemsRoutes,
    legacy: {
      method: 'GET',
      path: '/legacy/:legacyId',
      description:
        'Where an item from before the album moved off Convex is now, by its old ID, so old links can redirect. For a signed-in user.',
      pathParams: z.object({ legacyId: z.string().min(1) }),
      responses: {
        200: z.object({ itemId: z.string(), albumSlug: z.string() }),
        404: albumErrorSchema,
      },
    },
  },
  { pathPrefix: '/items' },
);
