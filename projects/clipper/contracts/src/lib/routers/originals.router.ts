import { z } from 'zod';

import { c } from '../contract';
import {
  createEditSchema,
  originalDetailSchema,
  originalGamesSchema,
  originalsPageSchema,
  originalsQuerySchema,
  originalUrlQuerySchema,
  originalUrlSchema,
} from '../originals';

const errorSchema = z.object({ message: z.string() });
const clipParams = z.object({ clipId: z.string().min(1) });

/**
 * The signed-in user's originals, the recordings they uploaded, and the editor that cuts one by
 * hand. Needs a user with a `clipper` grant; anyone else's original is a 404.
 */
export const originalsRouter = c.router(
  {
    page: {
      method: 'GET',
      path: '',
      description:
        'A page of the originals that are still uploaded, or of one game, newest recording first.',
      query: originalsQuerySchema,
      responses: { 200: originalsPageSchema, 403: errorSchema },
    },
    games: {
      method: 'GET',
      path: '/games',
      description: 'The games the user has originals of.',
      responses: { 200: originalGamesSchema, 403: errorSchema },
    },
    get: {
      method: 'GET',
      path: '/:clipId',
      description:
        'One original, with its cut by hand and where the pipeline cut it. A deleted one is still found, so the editor can say so (and point to its cut).',
      pathParams: clipParams,
      responses: {
        200: originalDetailSchema,
        403: errorSchema,
        404: errorSchema,
      },
    },
    url: {
      method: 'GET',
      path: '/:clipId/url',
      description:
        'A URL signed for the original, to play it, or with `download`, to save it under its game and recording time. It lasts long enough to edit with.',
      pathParams: clipParams,
      query: originalUrlQuerySchema,
      responses: {
        200: originalUrlSchema,
        403: errorSchema,
        404: errorSchema,
        /** It's been deleted. */
        409: errorSchema,
      },
    },
    edit: {
      method: 'POST',
      path: '/:clipId/edit',
      description:
        "Cuts the original by hand, once: the cut goes in the library, and once it's uploaded the original, its proxy and its thumbnail are deleted. Follow it with get. While it's being cut, asking again finds it; after it failed, asking again (with the same cut or another) retries it.",
      pathParams: clipParams,
      body: createEditSchema,
      responses: {
        202: originalDetailSchema,
        /** The cut is past the end of the original. */
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
        /** It's still in the pipeline, already cut, or deleted. */
        409: errorSchema,
      },
    },
    detect: {
      method: 'POST',
      path: '/:clipId/detect',
      description:
        "Asks AI where the moments worth posting in the original are, without cutting anything: follow it with get, whose `detect` has them once it's done, as hints for the editor. It costs what the pipeline's analysis does, under the same daily cap, whether or not the user has AI clips on. While it's looking, asking again finds it, as it does once it's done; after it failed, asking again tries again.",
      pathParams: clipParams,
      body: c.noBody(),
      responses: {
        202: originalDetailSchema,
        403: errorSchema,
        404: errorSchema,
        /** It's still in the pipeline, being cut, already cut, deleted, or too long to proxy. */
        409: errorSchema,
      },
    },
    delete: {
      method: 'DELETE',
      path: '/:clipId',
      description:
        'Deletes the original, its proxy and its thumbnail without cutting it. The clip and its cuts stay. Safe to retry.',
      pathParams: clipParams,
      body: c.noBody(),
      responses: {
        204: c.noBody(),
        403: errorSchema,
        404: errorSchema,
        /** It's being cut, auto detected or still in the pipeline. */
        409: errorSchema,
      },
    },
  },
  { pathPrefix: '/originals' },
);
