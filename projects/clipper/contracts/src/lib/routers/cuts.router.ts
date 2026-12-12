import { z } from 'zod';

import { c } from '../contract';
import {
  cutFileSchema,
  cutTranscriptSchema,
  cutVisibilitySchema,
  shareSchema,
  updateCutSchema,
} from '../library';

const errorSchema = z.object({ message: z.string() });
const cutParams = z.object({ cutId: z.string().min(1) });

/**
 * Cuts by ID, for their share pages. A public cut is anyone's to see and a private one only its
 * owner's: to anyone else it's a 404, the same as an ID that was never a cut.
 */
export const cutsRouter = c.router(
  {
    get: {
      method: 'GET',
      path: '/:cutId',
      description:
        "A cut's share page. A signed-in user's token is optional: with it, the owner sees their private cuts and can change them.",
      pathParams: cutParams,
      responses: { 200: shareSchema, 404: errorSchema },
    },
    download: {
      method: 'GET',
      path: '/:cutId/download',
      description:
        "A short-lived URL that saves the cut's video under its title. Its owner can always download it, and anyone else once it's public; a private cut is a 404 to everyone else, as its share page is. A signed-in user's token is optional.",
      pathParams: cutParams,
      responses: { 200: z.object({ url: z.string() }), 404: errorSchema },
    },
    update: {
      method: 'PATCH',
      path: '/:cutId',
      description:
        "Renames the signed-in user's cut, or makes it public or private. A visibility change moves `visibilityVersion` on, so a link copied afterwards is new to link previews.",
      pathParams: cutParams,
      body: updateCutSchema,
      responses: {
        200: z.object({
          title: z.string(),
          visibility: cutVisibilitySchema,
          visibilityVersion: z.number().int(),
        }),
        403: errorSchema,
        404: errorSchema,
      },
    },
    delete: {
      method: 'DELETE',
      path: '/:cutId',
      description:
        "Deletes the signed-in user's cut for good: its video, thumbnail and embed, its transcript and its vectors. What it cost to find stays in its clip job. Its share link is a 404 from then on. If it fails partway, asking again finishes it.",
      pathParams: cutParams,
      body: c.noBody(),
      responses: { 204: c.noBody(), 403: errorSchema, 404: errorSchema },
    },
    transcript: {
      method: 'GET',
      path: '/:cutId/transcript',
      description:
        "What's said in the signed-in user's cut, line by line, and where indexing it for search is. Anyone else's cut is a 404.",
      pathParams: cutParams,
      responses: {
        200: cutTranscriptSchema,
        403: errorSchema,
        404: errorSchema,
      },
    },
    media: {
      method: 'GET',
      path: '/:cutId/media/:file',
      description:
        "A public cut's video, embed or thumbnail, as a URL signed for the current window, for links that redirect to it. Private cuts are a 404, even the owner's: those links are cached publicly.",
      pathParams: cutParams.extend({ file: cutFileSchema }),
      responses: {
        200: z.object({
          url: z.string(),
          /** How long a response holding it can be cached: until its signing window ends. */
          maxAgeSec: z.number().int(),
        }),
        404: errorSchema,
      },
    },
    embedObject: {
      method: 'GET',
      path: '/:cutId/embed-object',
      description:
        "Where a public cut's embed is stored (the cut itself without one), for the media embed service, which streams it. Needs the API token.",
      pathParams: cutParams,
      responses: {
        200: z.object({ bucket: z.string(), key: z.string() }),
        404: errorSchema,
      },
    },
  },
  { pathPrefix: '/cuts' },
);
