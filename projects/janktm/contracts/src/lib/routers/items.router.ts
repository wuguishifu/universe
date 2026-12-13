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

export const itemsRouter = c.router(
  {
    get: {
      method: 'GET',
      path: '/:itemId',
      description:
        'One listed item, with its lightbox image, video, a download of the original, and its neighbors. For a signed-in user.',
      pathParams: z.object({ itemId: z.string() }),
      responses: { 200: albumItemSchema, 404: albumErrorSchema },
    },
    legacy: {
      method: 'GET',
      path: '/legacy/:legacyId',
      description:
        'Where an item from before the album moved off Convex is now, by its old ID, so old links can redirect. For a signed-in user.',
      pathParams: z.object({ legacyId: z.string().min(1) }),
      responses: {
        200: z.object({ itemId: z.string(), albumSlug: z.string() }),
        404: albumErrorSchema,
      },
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
  },
  { pathPrefix: '/items' },
);
