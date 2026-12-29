import { z } from 'zod';

import { oc } from '../contract';
import {
  cutFileSchema,
  cutVisibilitySchema,
  shareSchema,
  updateCutSchema,
} from '../library';

const cutParams = z.object({ cutId: z.string().min(1) });

/**
 * Cuts by ID, for their share pages. A public cut is anyone's to see and a private one only its
 * owner's: to anyone else it's a 404, the same as an ID that was never a cut.
 */
export const cutsRouter = oc.prefix('/cuts').router({
  get: oc
    .route({
      method: 'GET',
      path: '/{cutId}',
      description:
        "A cut's share page. A signed-in user's token is optional: with it, the owner sees their private cuts and can change them.",
    })
    .input(z.object({ params: cutParams }))
    .output(shareSchema)
    .errors({ NOT_FOUND: {} }),
  download: oc
    .route({
      method: 'GET',
      path: '/{cutId}/download',
      description:
        "A short-lived URL that saves the cut's video under its title. Its owner can always download it, and anyone else once it's public; a private cut is a 404 to everyone else, as its share page is. A signed-in user's token is optional.",
    })
    .input(z.object({ params: cutParams }))
    .output(z.object({ url: z.string() }))
    .errors({ NOT_FOUND: {} }),
  update: oc
    .route({
      method: 'PATCH',
      path: '/{cutId}',
      description:
        "Renames the signed-in user's cut, rewrites its description, or makes it public or private. A visibility change moves `visibilityVersion` on, so a link copied afterwards is new to link previews.",
    })
    .input(z.object({ params: cutParams, body: updateCutSchema }))
    .output(
      z.object({
        title: z.string(),
        visibility: cutVisibilitySchema,
        visibilityVersion: z.number().int(),
        description: z.string().nullable(),
      }),
    )
    .errors({ NOT_FOUND: {} }),
  keep: oc
    .route({
      method: 'POST',
      path: '/{cutId}/keep',
      successStatus: 204,
      description:
        "Keeps the signed-in user's new AI cut. One that's kept already stays as it is, so it's safe to retry. Editing a cut or making it public keeps it too, and so does time.",
    })
    .input(z.object({ params: cutParams }))
    .output(z.void())
    .errors({ NOT_FOUND: {} }),
  delete: oc
    .route({
      method: 'DELETE',
      path: '/{cutId}',
      successStatus: 204,
      description:
        "Deletes the signed-in user's cut for good: its video, thumbnail and embed. What it cost to find stays in its clip job. Its share link is a 404 from then on. If it fails partway, asking again finishes it.",
    })
    .input(z.object({ params: cutParams }))
    .output(z.void())
    .errors({ NOT_FOUND: {} }),
  media: oc
    .route({
      method: 'GET',
      path: '/{cutId}/media/{file}',
      description:
        "A public cut's video, embed or thumbnail, as a URL signed for the current window, for links that redirect to it. Private cuts are a 404, even the owner's: those links are cached publicly.",
    })
    .input(z.object({ params: cutParams.extend({ file: cutFileSchema }) }))
    .output(
      z.object({
        url: z.string(),
        /** How long a response holding it can be cached: until its signing window ends. */
        maxAgeSec: z.number().int(),
      }),
    )
    .errors({ NOT_FOUND: {} }),
  embedObject: oc
    .route({
      method: 'GET',
      path: '/{cutId}/embed-object',
      description:
        "Where a public cut's embed is stored (the cut itself without one), for the media embed service, which streams it. Needs the API token.",
    })
    .input(z.object({ params: cutParams }))
    .output(z.object({ bucket: z.string(), key: z.string() }))
    .errors({ NOT_FOUND: {} }),
});
