import { z } from 'zod';

import { oc } from '../contract';
import {
  createEditSchema,
  originalDetailSchema,
  originalGamesSchema,
  originalsPageSchema,
  originalsQuerySchema,
  originalUrlQuerySchema,
  originalUrlSchema,
} from '../originals';

const clipParams = z.object({ clipId: z.string().min(1) });

/**
 * The signed-in user's originals, the recordings they uploaded, and the editor that cuts one by
 * hand. Needs a user with a `clipper` grant; anyone else's original is a 404.
 */
export const originalsRouter = oc.prefix('/originals').router({
  page: oc
    .route({
      method: 'GET',
      path: '/',
      description:
        'A page of the originals that are still uploaded, or of one game, newest recording first.',
    })
    .input(z.object({ query: originalsQuerySchema }))
    .output(originalsPageSchema),
  games: oc
    .route({
      method: 'GET',
      path: '/games',
      description: 'The games the user has originals of.',
    })
    .output(originalGamesSchema),
  get: oc
    .route({
      method: 'GET',
      path: '/{clipId}',
      description:
        'One original, with its cut by hand and where the pipeline cut it. A deleted one is still found, so the editor can say so (and point to its cut).',
    })
    .input(z.object({ params: clipParams }))
    .output(originalDetailSchema)
    .errors({ NOT_FOUND: {} }),
  url: oc
    .route({
      method: 'GET',
      path: '/{clipId}/url',
      description:
        'A URL signed for the original, to play it, or with `download`, to save it under its game and recording time. It lasts long enough to edit with.',
    })
    .input(z.object({ params: clipParams, query: originalUrlQuerySchema }))
    .output(originalUrlSchema)
    .errors({
      NOT_FOUND: {},
      /** It's been deleted. */
      CONFLICT: {},
    }),
  edit: oc
    .route({
      method: 'POST',
      path: '/{clipId}/edit',
      successStatus: 202,
      description:
        "Cuts the original by hand, once: the cut goes in the library, and once it's uploaded the original, its proxy and its thumbnail are deleted. Follow it with get. While it's being cut, asking again finds it; after it failed, asking again (with the same cut or another) retries it.",
    })
    .input(z.object({ params: clipParams, body: createEditSchema }))
    .output(originalDetailSchema)
    .errors({
      /** The cut is past the end of the original. */
      BAD_REQUEST: {},
      NOT_FOUND: {},
      /** It's still in the pipeline, already cut, or deleted. */
      CONFLICT: {},
    }),
  detect: oc
    .route({
      method: 'POST',
      path: '/{clipId}/detect',
      successStatus: 202,
      description:
        "Asks AI where the moments worth posting in the original are, without cutting anything: follow it with get, whose `detect` has them once it's done, as hints for the editor. It costs what the pipeline's analysis does, under the same daily cap, whether or not the user has AI clips on. Each original is analyzed once, so one the pipeline has been over is refused, unless that failed or was cancelled. While it's looking, asking again finds it, as it does once it's done; after it failed, asking again tries again.",
    })
    .input(z.object({ params: clipParams }))
    .output(originalDetailSchema)
    .errors({
      NOT_FOUND: {},
      /**
       * It's still in the pipeline, already been through it, being cut, already cut, deleted, or too
       * long to proxy.
       */
      CONFLICT: {},
    }),
  delete: oc
    .route({
      method: 'DELETE',
      path: '/{clipId}',
      successStatus: 204,
      description:
        'Deletes the original, its proxy and its thumbnail without cutting it. The clip and its cuts stay. Safe to retry.',
    })
    .input(z.object({ params: clipParams }))
    .output(z.void())
    .errors({
      NOT_FOUND: {},
      /** It's being cut, auto detected or still in the pipeline. */
      CONFLICT: {},
    }),
});
