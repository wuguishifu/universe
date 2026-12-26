import { z } from 'zod';

import { c } from '../contract';
import {
  libraryFilterSchema,
  libraryFiltersSchema,
  libraryPageSchema,
  libraryQuerySchema,
} from '../library';
import { userProfileSchema } from '../users';

const errorSchema = z.object({ message: z.string() });
const userParams = z.object({ userId: z.string().min(1).max(100) });

/**
 * Other users and their public cuts, for their profile pages. Needs a user with a `clipper` grant.
 * Only public cuts are listed, even to their owner, and a user ID that isn't anyone's looks like a
 * user with no name and no public cuts.
 */
export const usersRouter = c.router(
  {
    get: {
      method: 'GET',
      path: '/:userId',
      description: 'A user as others see them.',
      pathParams: userParams,
      responses: { 200: userProfileSchema, 403: errorSchema },
    },
    cuts: {
      method: 'GET',
      path: '/:userId/cuts',
      description:
        "A page of the user's current public cuts, or of those of one game and/or category, by recording time; or with `q`, the ones that best match a search. The same as the library, of public cuts only, and searched by title alone.",
      pathParams: userParams,
      query: libraryQuerySchema,
      responses: { 200: libraryPageSchema, 403: errorSchema },
    },
    filters: {
      method: 'GET',
      path: '/:userId/cuts/filters',
      description:
        'The games and categories the user has public cuts of, each counted within the other filter.',
      pathParams: userParams,
      query: libraryFilterSchema,
      responses: { 200: libraryFiltersSchema, 403: errorSchema },
    },
  },
  { pathPrefix: '/users' },
);
