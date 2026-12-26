import { z } from 'zod';

import { oc } from '../contract';
import {
  libraryFilterSchema,
  libraryFiltersSchema,
  libraryPageSchema,
  libraryQuerySchema,
} from '../library';

/** The signed-in user's own cuts. Needs a user with a `clipper` grant; the API token has none. */
export const libraryRouter = oc.prefix('/library').router({
  page: oc
    .route({
      method: 'GET',
      path: '/',
      description:
        'A page of the current cuts, or of those of one game and/or category, by recording time; or with `q`, the ones that best match a search.',
    })
    .input(z.object({ query: libraryQuerySchema }))
    .output(libraryPageSchema),
  filters: oc
    .route({
      method: 'GET',
      path: '/filters',
      description:
        'The games and categories the user has cuts of, each counted within the other filter.',
    })
    .input(z.object({ query: libraryFilterSchema }))
    .output(libraryFiltersSchema),
});
