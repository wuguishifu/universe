import { z } from 'zod';

import { oc } from '../contract';
import {
  libraryFilterSchema,
  libraryFiltersSchema,
  libraryPageSchema,
  libraryQuerySchema,
} from '../library';
import { userProfileSchema } from '../users';

const userParams = z.object({ userId: z.string().min(1).max(100) });

/**
 * Other users and their public cuts, for their profile pages. Needs a user with a `clipper` grant.
 * Only public cuts are listed, even to their owner, and a user ID that isn't anyone's looks like a
 * user with no name and no public cuts.
 */
export const usersRouter = oc.prefix('/users').router({
  get: oc
    .route({
      method: 'GET',
      path: '/{userId}',
      description: 'A user as others see them.',
    })
    .input(z.object({ params: userParams }))
    .output(userProfileSchema),
  cuts: oc
    .route({
      method: 'GET',
      path: '/{userId}/cuts',
      description:
        "A page of the user's current public cuts, or of those of one game and/or category, by recording time; or with `q`, the ones that best match a search. The same as the library, of public cuts only, and searched by title alone.",
    })
    .input(z.object({ params: userParams, query: libraryQuerySchema }))
    .output(libraryPageSchema),
  filters: oc
    .route({
      method: 'GET',
      path: '/{userId}/cuts/filters',
      description:
        'The games and categories the user has public cuts of, each counted within the other filter.',
    })
    .input(z.object({ params: userParams, query: libraryFilterSchema }))
    .output(libraryFiltersSchema),
});
