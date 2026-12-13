import { z } from 'zod';

import {
  albumErrorSchema,
  albumItemsPageSchema,
  albumItemsQuerySchema,
  albumSchema,
} from '../album';
import { c } from '../contract';

/**
 * When an album happened, in whole milliseconds. The service answers `invalid_date` for one outside
 * 1900 to 2200, which this doesn't check, so the app gets that code rather than a generic 400.
 */
const albumDateSchema = z.number().int();

/**
 * A library's albums, for a signed-in user. Unprefixed: an app mounts it (at `/albums`), and can
 * add its own routes next to these.
 */
export const albumsRoutes = c.router({
  list: {
    method: 'GET',
    path: '',
    description:
      'Every album, newest first by `happenedAt`, or by when it was made while that is unset.',
    responses: { 200: z.array(albumSchema) },
  },
  create: {
    method: 'POST',
    path: '',
    description:
      'Makes an empty album to upload into. Its slug comes from the title, made unique.',
    body: z.object({
      title: z.string(),
      happenedAt: albumDateSchema.optional(),
    }),
    responses: { 201: albumSchema, 400: albumErrorSchema },
  },
  getBySlug: {
    method: 'GET',
    path: '/by-slug/:slug',
    pathParams: z.object({ slug: z.string().min(1) }),
    responses: { 200: albumSchema, 404: albumErrorSchema },
  },
  update: {
    method: 'PATCH',
    path: '/:albumId',
    description:
      'Sets when the album happened, or clears it (null) so it sorts by when it was made.',
    pathParams: z.object({ albumId: z.string() }),
    body: z.object({ happenedAt: albumDateSchema.nullable() }),
    responses: {
      200: albumSchema,
      400: albumErrorSchema,
      404: albumErrorSchema,
    },
  },
  items: {
    method: 'GET',
    path: '/:albumId/items',
    description:
      "A page of the album's listed items, by when they were taken, with what the grid needs.",
    pathParams: z.object({ albumId: z.string() }),
    query: albumItemsQuerySchema,
    responses: { 200: albumItemsPageSchema, 404: albumErrorSchema },
  },
});
