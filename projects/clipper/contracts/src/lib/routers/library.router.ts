import { z } from 'zod';

import { oc } from '../contract';
import {
  libraryFiltersSchema,
  libraryPageSchema,
  ownLibraryFilterSchema,
  ownLibraryQuerySchema,
} from '../library';

/** The signed-in user's own cuts. Needs a user with a `clipper` grant; the API token has none. */
export const libraryRouter = oc.prefix('/library').router({
  page: oc
    .route({
      method: 'GET',
      path: '/',
      description:
        "A page of the user's cuts, or of those of one game and/or category, or only the new ones, by recording time; or with `q`, the ones that best match a search.",
    })
    .input(z.object({ query: ownLibraryQuerySchema }))
    .output(libraryPageSchema),
  filters: oc
    .route({
      method: 'GET',
      path: '/filters',
      description:
        'The games and categories the user has cuts of, each counted within the other filter.',
    })
    .input(z.object({ query: ownLibraryFilterSchema }))
    .output(libraryFiltersSchema),
});
