import { z } from 'zod';

import { albumErrorSchema, albumItemSchema } from '../album';
import { c } from '../contract';
import { errorSchema, jobStatusSchema } from '../jobs';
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
 * `get` is for a signed-in user; `reprocess` and `reprocessStatus` are admin routes. Unprefixed: an
 * app mounts it (at `/items`), and can add its own item routes next to these.
 */
export const itemsRoutes = c.router({
  get: {
    method: 'GET',
    path: '/:itemId',
    description:
      "One listed item, with its lightbox image, video, a download of the original, and its neighbors in an album. That's the one with the slug `album` if the item is in it, else the first the caller can see that it was added to. For a signed-in user.",
    pathParams: z.object({ itemId: z.string() }),
    query: z.object({ album: z.string().optional() }),
    responses: { 200: albumItemSchema, 404: albumErrorSchema },
  },
  reprocess: {
    method: 'POST',
    path: '/reprocess',
    description:
      "Regenerates the selected items' derivatives (e.g. after changing the presets). Runs as a job; follow it with reprocessStatus.",
    body: reprocessBodySchema,
    responses: {
      202: z.object({ reprocessId: z.string().optional() }),
    },
  },
  reprocessStatus: {
    method: 'GET',
    path: '/reprocess/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: {
      200: jobStatusSchema(
        z.object({
          selector: reprocessSelectorSchema,
          derivatives: z.array(derivativeKindSchema).min(1).optional(),
        }),
        z.object({ queued: z.number() }),
      ),
      404: errorSchema,
    },
  },
});
