import { z } from 'zod';

import {
  albumItemsPageSchema,
  albumItemsQuerySchema,
  albumSchema,
} from '../album';
import { oc } from '../contract';

/**
 * When an album happened, in whole milliseconds. The service answers `invalid_date` for one outside
 * 1900 to 2200, which this doesn't check, so the app gets that code rather than a generic 400.
 */
const albumDateSchema = z.number().int();

/**
 * A library's albums, for a signed-in user. Unprefixed: an app mounts it (at `/albums`), and can
 * add its own routes next to these.
 */
export const albumsRoutes = {
  list: oc
    .route({
      method: 'GET',
      path: '/',
      description:
        'Every album, newest first by `happenedAt`, or by when it was made while that is unset.',
    })
    .output(z.array(albumSchema)),
  create: oc
    .route({
      method: 'POST',
      path: '/',
      successStatus: 201,
      description:
        'Makes an empty album to upload into. Its slug comes from the title, made unique.',
    })
    .input(
      z.object({
        body: z.object({
          title: z.string(),
          happenedAt: albumDateSchema.optional(),
        }),
      }),
    )
    .output(albumSchema)
    .errors({
      empty_title: { status: 400 },
      title_too_long: { status: 400 },
      invalid_date: { status: 400 },
    }),
  getBySlug: oc
    .route({ method: 'GET', path: '/by-slug/{slug}' })
    .input(z.object({ params: z.object({ slug: z.string().min(1) }) }))
    .output(albumSchema)
    .errors({ not_found: { status: 404 } }),
  update: oc
    .route({
      method: 'PATCH',
      path: '/{albumId}',
      description:
        'Sets when the album happened, or clears it (null) so it sorts by when it was made.',
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        body: z.object({ happenedAt: albumDateSchema.nullable() }),
      }),
    )
    .output(albumSchema)
    .errors({ invalid_date: { status: 400 }, not_found: { status: 404 } }),
  items: oc
    .route({
      method: 'GET',
      path: '/{albumId}/items',
      description:
        "A page of the album's listed items, newest first by when they were taken, with what the grid needs.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        query: albumItemsQuerySchema,
      }),
    )
    .output(albumItemsPageSchema)
    .errors({ not_found: { status: 404 } }),
};
