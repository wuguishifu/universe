import { z } from 'zod';

import { c } from '../contract';
import {
  libraryFilterSchema,
  libraryFiltersSchema,
  libraryPageSchema,
  libraryQuerySchema,
} from '../library';

const errorSchema = z.object({ message: z.string() });

/** The signed-in user's own cuts. Needs a user with a `clipper` grant; the API token has none. */
export const libraryRouter = c.router(
  {
    page: {
      method: 'GET',
      path: '',
      description:
        'A page of the current cuts, or of those of one game and/or category, by recording time; or with `q`, the ones that best match a search.',
      query: libraryQuerySchema,
      responses: { 200: libraryPageSchema, 403: errorSchema },
    },
    filters: {
      method: 'GET',
      path: '/filters',
      description:
        'The games and categories the user has cuts of, each counted within the other filter.',
      query: libraryFilterSchema,
      responses: { 200: libraryFiltersSchema, 403: errorSchema },
    },
  },
  { pathPrefix: '/library' },
);
