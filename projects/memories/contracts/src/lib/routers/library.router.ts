import { z } from 'zod';

import {
  albumItemSchema,
  albumItemsPageSchema,
  albumItemsQuerySchema,
} from '@libs/photos-library-contracts';

import { oc } from '../contract';

import { MAX_DELETE_ITEMS } from './album-items.router';

/** `true` for only what's in no album or thread. Any other text is refused, not taken as true. */
const unfiledSchema = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

/** An item in its uploader's library. Its `prev` is newer and its `next` older. */
export const libraryItemSchema = albumItemSchema.extend({
  /** The albums it's in that the caller can see, by when it was added. */
  albums: z.array(
    z.object({ id: z.string(), slug: z.string(), title: z.string() }),
  ),
  /** The caller's threads it's in, by when it was added. */
  threads: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

/** The caller's library: everything they uploaded, whether it's in albums or not. */
export const libraryRoutes = {
  items: oc
    .route({
      method: 'GET',
      path: '/items',
      description:
        "A page of the caller's listed items, newest first by when they were taken. With `unfiled`, only those in no album or thread.",
    })
    .input(
      z.object({
        query: albumItemsQuerySchema.extend({ unfiled: unfiledSchema }),
      }),
    )
    .output(albumItemsPageSchema),
  item: oc
    .route({
      method: 'GET',
      path: '/items/{itemId}',
      description:
        "One of the caller's listed items, with everything the lightbox shows, its neighbors in the library (with `unfiled`, among those in no album or thread) and the albums and threads it's in.",
    })
    .input(
      z.object({
        params: z.object({ itemId: z.string() }),
        query: z.object({ unfiled: unfiledSchema }),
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
