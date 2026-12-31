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

/** Most items one `setFavorites` call takes. */
export const MAX_FAVORITE_ITEMS = 1000;

/** Any other text is refused, not taken as true. */
const flagSchema = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

/** Which of the library to list. With both, what's in both. */
const filterSchema = z.object({
  /** Only what's in no album. */
  unfiled: flagSchema,
  /** Only the caller's favorites. */
  favorites: flagSchema,
});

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
        "A page of the caller's listed items, newest first by when they were taken. With `unfiled`, only those in no album, and with `favorites`, only their favorites. With `month`, a page of that month's.",
    })
    .input(
      z.object({
        query: filterSchema.and(monthItemsQuerySchema),
      }),
    )
    .output(albumItemsPageSchema),
  months: oc
    .route({
      method: 'GET',
      path: '/months',
      description:
        "How many of the caller's `items` were taken each month, with the same filters.",
    })
    .input(z.object({ query: filterSchema.and(monthsQuerySchema) }))
    .output(listMonthsSchema),
  itemIds: oc
    .route({
      method: 'GET',
      path: '/ids',
      description:
        "Which of the caller's `items` are from one to another, or in a month, as it is now, with the same filters. `not_found` if either item isn't one of them.",
    })
    .input(z.object({ query: filterSchema.and(itemIdsQuerySchema) }))
    .output(selectableItemsSchema)
    .errors({ not_found: { status: 404 } }),
  item: oc
    .route({
      method: 'GET',
      path: '/items/{itemId}',
      description:
        "One of the caller's listed items, with everything the lightbox shows, its neighbors in the library (with `items`' filters, among those) and the albums it's in.",
    })
    .input(
      z.object({
        params: z.object({ itemId: z.string() }),
        query: filterSchema,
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
  favoriteIds: oc
    .route({
      method: 'GET',
      path: '/favorites',
      description:
        "The IDs of all the caller's favorites, in no order, to mark them wherever they're shown (an album they're in, say). `items` with `favorites` lists the items themselves.",
    })
    .output(z.object({ itemIds: z.array(z.string()) })),
  setFavorites: oc
    .route({
      method: 'POST',
      path: '/favorites',
      description:
        "Makes items favorites, or with `favorite` false, not favorites. Ones that are already, and IDs that aren't items, are skipped. Someone's favorites are only from their own library: if one isn't the caller's, nothing changes (`not_uploader`).",
    })
    .input(
      z.object({
        body: z.object({
          itemIds: z.array(z.string().min(1)).min(1).max(MAX_FAVORITE_ITEMS),
          favorite: z.boolean(),
        }),
      }),
    )
    .output(
      z.object({
        /** How many of them are now, and weren't, or the other way around. */
        changed: z.number().int(),
      }),
    )
    .errors({ not_uploader: { status: 403 } }),
};
