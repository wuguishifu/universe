import { z } from 'zod';

import {
  albumItemSchema,
  albumItemsPageSchema,
  itemIdsQuerySchema,
  selectableItemsSchema,
  listMonthsSchema,
  monthItemsQuerySchema,
  monthsQuerySchema,
} from '@libs/photos-library-contracts';

import { oc } from '../contract';

import { MAX_DELETE_ITEMS } from './album-items.router';

/** `true` for only what's in no album. Any other text is refused, not taken as true. */
const unfiledSchema = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const unfiledQuerySchema = z.object({ unfiled: unfiledSchema });

/** An item in its uploader's library. Its `prev` is newer and its `next` older. */
export const libraryItemSchema = albumItemSchema.extend({
  /** The albums it's in that the caller can see, by when it was added. */
  albums: z.array(
    z.object({ id: z.string(), slug: z.string(), title: z.string() }),
  ),
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

/** The caller's library: everything they uploaded, whether it's in albums or not. */
export const libraryRoutes = {
  items: oc
    .route({
      method: 'GET',
      path: '/items',
      description:
        "A page of the caller's listed items, newest first by when they were taken. With `unfiled`, only those in no album. With `month`, a page of that month's.",
    })
    .input(
      z.object({
        query: monthItemsQuerySchema.extend({ unfiled: unfiledSchema }),
      }),
    )
    .output(albumItemsPageSchema),
  months: oc
    .route({
      method: 'GET',
      path: '/months',
      description:
        "How many of the caller's `items` were taken each month. With `unfiled`, only of those in no album.",
    })
    .input(
      z.object({ query: monthsQuerySchema.extend({ unfiled: unfiledSchema }) }),
    )
    .output(listMonthsSchema),
  itemIds: oc
    .route({
      method: 'GET',
      path: '/ids',
      description:
        "Which of the caller's `items` are from one to another, or in a month, as it is now. With `unfiled`, only those in no album. `not_found` if either item isn't one of them.",
    })
    .input(z.object({ query: unfiledQuerySchema.and(itemIdsQuerySchema) }))
    .output(selectableItemsSchema)
    .errors({ not_found: { status: 404 } }),
  item: oc
    .route({
      method: 'GET',
      path: '/items/{itemId}',
      description:
        "One of the caller's listed items, with everything the lightbox shows, its neighbors in the library (with `unfiled`, among those in no album) and the albums it's in.",
    })
    .input(
      z.object({
        params: z.object({ itemId: z.string() }),
        query: unfiledQuerySchema,
      }),
    )
    .output(libraryItemSchema)
    .errors({ not_found: { status: 404 } }),
  deleteItems: oc
    .route({
      method: 'POST',
      path: '/items/delete',
      description:
        "Deletes items for good, from every album they're in, as `albums.deleteItems` does. IDs that aren't items (deleted already, say) are skipped. If one isn't the caller's, none are deleted (`not_uploader`).",
    })
    .input(
      z.object({
        body: z.object({
          itemIds: z.array(z.string().min(1)).min(1).max(MAX_DELETE_ITEMS),
        }),
      }),
    )
    .output(
      z.object({
        /** How many of them there were, and are gone now. */
        deleted: z.number().int(),
      }),
    )
    .errors({ not_uploader: { status: 403 } }),
};
