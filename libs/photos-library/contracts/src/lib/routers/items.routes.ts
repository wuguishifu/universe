import { z } from 'zod';

import { albumItemSchema } from '../album';
import { oc } from '../contract';
import { jobStatusSchema } from '../jobs';
import { derivativeKindSchema, reprocessSelectorSchema } from '../selectors';

export const reprocessBodySchema = z
  .object({
    itemIds: z.array(z.string().min(1)).min(1).max(500).optional(),
    /** An album's slug. */
    album: z.string().min(1).optional(),
    kind: z.enum(['photo', 'video']).optional(),
    /** Everything; required to select everything, so an empty body can't. */
    all: z.literal(true).optional(),
    /** Only these (that apply to each item); default all. */
    derivatives: z.array(derivativeKindSchema).min(1).optional(),
  })
  .strict()
  .refine((body) => body.itemIds || body.album || body.kind || body.all, {
    message: 'Select items with itemIds, album, kind, or all: true',
  })
  .refine((body) => !(body.itemIds && (body.album || body.kind || body.all)), {
    message: 'itemIds selects items on its own',
  });
export type ReprocessBody = z.infer<typeof reprocessBodySchema>;

/**
 * `get` and `original` are for a signed-in user; `reprocess` and `reprocessStatus` are admin routes. Unprefixed: an
 * app mounts it (at `/items`), and can add its own item routes next to these.
 */
export const itemsRoutes = {
  get: oc
    .route({
      method: 'GET',
      path: '/{itemId}',
      description:
        "One listed item, with its lightbox image, video, a download of the original, and its neighbors in an album. That's the one with the slug `album` if the item is in it, else the first the caller can see that it was added to. For a signed-in user.",
    })
    .input(
      z.object({
        params: z.object({ itemId: z.string() }),
        query: z.object({ album: z.string().optional() }),
      }),
    )
    .output(albumItemSchema)
    .errors({ not_found: { status: 404 } }),
  original: oc
    .route({
      method: 'GET',
      path: '/{itemId}/original',
      description:
        "An item's original file, with when it was taken added to its metadata if it has no date of its own. Only needed when the item's `original.mayLackDate` is set: `original.url` is the file as it was uploaded, straight from storage. For a signed-in user.",
    })
    .input(z.object({ params: z.object({ itemId: z.string() }) }))
    .output(z.file())
    .errors({ not_found: { status: 404 }, too_large: { status: 413 } }),
  reprocess: oc
    .route({
      method: 'POST',
      path: '/reprocess',
      successStatus: 202,
      description:
        "Regenerates the selected items' derivatives (e.g. after changing the presets). Runs as a job; follow it with reprocessStatus.",
    })
    .input(z.object({ body: reprocessBodySchema }))
    .output(z.object({ reprocessId: z.string().optional() })),
  reprocessStatus: oc
    .route({ method: 'GET', path: '/reprocess/{id}' })
    .input(z.object({ params: z.object({ id: z.string().min(1) }) }))
    .output(
      jobStatusSchema(
        z.object({
          selector: reprocessSelectorSchema,
          derivatives: z.array(derivativeKindSchema).min(1).optional(),
        }),
        z.object({ queued: z.number() }),
      ),
    )
    .errors({ NOT_FOUND: {} }),
};
