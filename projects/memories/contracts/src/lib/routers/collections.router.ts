import { z } from 'zod';

import {
  albumItemSchema,
  albumItemsPageSchema,
  albumItemsQuerySchema,
  albumItemSummarySchema,
  itemIdsQuerySchema,
  selectableItemsSchema,
  listMonthsSchema,
  monthItemsQuerySchema,
  monthsQuerySchema,
  signedMediaSchema,
  startedUploadSchema,
  startUploadBodySchema,
  startUploadErrors,
} from '@libs/photos-library-contracts';

import { oc } from '../contract';

/** Longest collection title taken. */
export const MAX_COLLECTION_TITLE_LENGTH = 200;
/** Most items one `create`, `addItems` or `removeItems` call takes. */
export const MAX_COLLECTION_ITEMS = 1000;
/** Most thumbnails a collection has in `covers`. */
export const COLLECTION_COVERS = 4;

/** A named part of an album: an album inside an album, one level deep. */
export const collectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** The album it's part of. Whoever can see that can see and change the collection. */
  album: z.object({ id: z.string(), slug: z.string(), title: z.string() }),
  /** Listed (ready) items. */
  itemCount: z.number().int(),
  /** The first and last listed items' capture times; null while it has none. */
  startAt: z.number().nullable(),
  endAt: z.number().nullable(),
  /** When it was made. It's placed by this while it has no listed items, or by `endAt`. */
  createdAt: z.number(),
  /** Its earliest few listed items' thumbnails, oldest first. */
  covers: z.array(signedMediaSchema).max(COLLECTION_COVERS),
});
export type Collection = z.infer<typeof collectionSchema>;

const pageFields = {
  /** From 1. A page past the end has nothing on it. */
  page: z.number().int(),
  pageSize: z.number().int(),
  pageCount: z.number().int(),
  total: z.number().int(),
};

export const collectionsPageSchema = z.object({
  collections: z.array(collectionSchema),
  ...pageFields,
});
export type CollectionsPage = z.infer<typeof collectionsPageSchema>;

/** One thing in an album's grid: an item that's in none of its collections, or a collection. */
export const albumEntrySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('item'), item: albumItemSummarySchema }),
  z.object({ type: z.literal('collection'), collection: collectionSchema }),
]);
export type AlbumEntry = z.infer<typeof albumEntrySchema>;

export const albumEntriesPageSchema = z.object({
  entries: z.array(albumEntrySchema),
  ...pageFields,
});
export type AlbumEntriesPage = z.infer<typeof albumEntriesPageSchema>;

/** Which of an album's entries are in a range or a month, with what selecting its items needs. */
export const albumEntryIdsSchema = z.object({
  /** In the album's order, as many as there are. */
  entries: z.array(
    z.discriminatedUnion('type', [
      selectableItemsSchema.shape.items.element.extend({
        type: z.literal('item'),
      }),
      z.object({ type: z.literal('collection'), id: z.string() }),
    ]),
  ),
});
export type AlbumEntryIds = z.infer<typeof albumEntryIdsSchema>;

export const albumEntryMonthsSchema = z.object({
  /** As `listMonthsSchema`'s. */
  months: z.array(
    listMonthsSchema.shape.months.element.extend({
      /** Which of its entries are collections, in the album's order. */
      collectionIds: z.array(z.string()),
    }),
  ),
});
export type AlbumEntryMonths = z.infer<typeof albumEntryMonthsSchema>;

/** An album with each of its collections shown as one thing, next to `albums.items`' every item. */
export const albumEntriesRoutes = {
  entries: oc
    .route({
      method: 'GET',
      path: '/{albumId}/entries',
      description:
        "A page of the album with each collection as one entry, among the items that are in none. Newest first: items by when they were taken, and a collection by its latest item's time, or by when it was made while it has none. With `month`, a page of that month's. `not_found` for an album the caller can't see.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        query: monthItemsQuerySchema,
      }),
    )
    .output(albumEntriesPageSchema)
    .errors({ not_found: { status: 404 } }),
  entryMonths: oc
    .route({
      method: 'GET',
      path: '/{albumId}/entries/months',
      description:
        "How many of the album's `entries` each month has, a collection counting once, in the month it's placed in.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        query: monthsQuerySchema,
      }),
    )
    .output(albumEntryMonthsSchema)
    .errors({ not_found: { status: 404 } }),
  entryIds: oc
    .route({
      method: 'GET',
      path: '/{albumId}/entries/ids',
      description:
        "Which of the album's `entries` are from one item to another, or in a month, as it is now, with the collections among them. `not_found` for an album the caller can't see, or if either item isn't one of them (it was just put in a collection, say).",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        query: itemIdsQuerySchema,
      }),
    )
    .output(albumEntryIdsSchema)
    .errors({ not_found: { status: 404 } }),
  entryItem: oc
    .route({
      method: 'GET',
      path: '/{albumId}/entries/items/{itemId}',
      description:
        "One of the album's listed items, with everything the lightbox shows. Its neighbors are the items either side of it in `entries`, skipping collections, and its page is that list's. An item that's in a collection (it was just put in one, say) is placed where it would be. `not_found` if the album doesn't have it, or the caller can't see the album.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string(), itemId: z.string() }),
      }),
    )
    .output(albumItemSchema)
    .errors({ not_found: { status: 404 } }),
};

const collectionParams = z.object({ collectionId: z.string() });
const itemIdsSchema = z.array(z.string().min(1)).max(MAX_COLLECTION_ITEMS);

/**
 * The collections of every album the caller can see. Any of the album's members can make, change and
 * delete them, whoever uploaded what's in them: an item stays in the album either way. Every route
 * with a collection answers `not_found` for one in an album the caller can't see.
 */
export const collectionsRoutes = {
  list: oc
    .route({
      method: 'GET',
      path: '/',
      description:
        "A page of the caller's collections, or one album's (`albumId`), newest first by their latest item, or by when they were made while they have none.",
    })
    .input(
      z.object({
        query: albumItemsQuerySchema.extend({ albumId: z.string().optional() }),
      }),
    )
    .output(collectionsPageSchema),
  create: oc
    .route({
      method: 'POST',
      path: '/',
      successStatus: 201,
      description:
        "Makes a collection in an album, with any of the album's items in it. They leave any other collection of the album they're in. IDs that aren't the album's items are skipped. `not_found` for an album the caller can't see.",
    })
    .input(
      z.object({
        body: z.object({
          albumId: z.string(),
          title: z.string(),
          itemIds: itemIdsSchema.default([]),
        }),
      }),
    )
    .output(collectionSchema)
    .errors({
      empty_title: { status: 400 },
      title_too_long: { status: 400 },
      not_found: { status: 404 },
    }),
  get: oc
    .route({ method: 'GET', path: '/{collectionId}' })
    .input(z.object({ params: collectionParams }))
    .output(collectionSchema)
    .errors({ not_found: { status: 404 } }),
  update: oc
    .route({
      method: 'PATCH',
      path: '/{collectionId}',
      description: 'Renames a collection.',
    })
    .input(
      z.object({
        params: collectionParams,
        body: z.object({ title: z.string() }),
      }),
    )
    .output(collectionSchema)
    .errors({
      empty_title: { status: 400 },
      title_too_long: { status: 400 },
      not_found: { status: 404 },
    }),
  delete: oc
    .route({
      method: 'DELETE',
      path: '/{collectionId}',
      successStatus: 204,
      description:
        'Deletes a collection, and none of its items: they stay in the album.',
    })
    .input(z.object({ params: collectionParams }))
    .output(z.void())
    .errors({ not_found: { status: 404 } }),
  items: oc
    .route({
      method: 'GET',
      path: '/{collectionId}/items',
      description:
        "A page of the collection's listed items, newest first by when they were taken, with what the grid needs. With `month`, a page of that month's.",
    })
    .input(z.object({ params: collectionParams, query: monthItemsQuerySchema }))
    .output(albumItemsPageSchema)
    .errors({ not_found: { status: 404 } }),
  months: oc
    .route({
      method: 'GET',
      path: '/{collectionId}/months',
      description:
        "How many of the collection's `items` were taken each month.",
    })
    .input(z.object({ params: collectionParams, query: monthsQuerySchema }))
    .output(listMonthsSchema)
    .errors({ not_found: { status: 404 } }),
  itemIds: oc
    .route({
      method: 'GET',
      path: '/{collectionId}/ids',
      description:
        "Which of the collection's `items` are from one to another, or in a month, as it is now. `not_found` if either item isn't in it.",
    })
    .input(z.object({ params: collectionParams, query: itemIdsQuerySchema }))
    .output(selectableItemsSchema)
    .errors({ not_found: { status: 404 } }),
  item: oc
    .route({
      method: 'GET',
      path: '/{collectionId}/items/{itemId}',
      description:
        "One of the collection's listed items, with everything the lightbox shows, its neighbors in the collection, and the page of the collection it's on.",
    })
    .input(
      z.object({ params: collectionParams.extend({ itemId: z.string() }) }),
    )
    .output(albumItemSchema)
    .errors({ not_found: { status: 404 } }),
  startUpload: oc
    .route({
      method: 'POST',
      path: '/{collectionId}/uploads',
      successStatus: 201,
      description:
        "Starts uploading a file into the collection and its album, as `uploads.start` does for an album; the rest of `uploads` follows it. It's put in the collection as it becomes the album's item, even if the caller is gone by then. A file the album or the caller already has isn't kept twice: that item is put in the collection, out of any other of the album's. If the collection is deleted meanwhile, the file still goes in the album.",
    })
    .input(
      z.object({
        params: collectionParams,
        body: startUploadBodySchema.omit({ albumId: true }),
      }),
    )
    .output(startedUploadSchema)
    .errors(startUploadErrors),
  addItems: oc
    .route({
      method: 'POST',
      path: '/{collectionId}/items/add',
      description:
        "Puts items of the album in the collection. They leave any other collection of the album they're in. IDs that aren't the album's items are skipped.",
    })
    .input(
      z.object({
        params: collectionParams,
        body: z.object({ itemIds: itemIdsSchema.min(1) }),
      }),
    )
    .output(
      z.object({
        /** How many of them are in the collection now, and weren't. */
        added: z.number().int(),
      }),
    )
    .errors({ not_found: { status: 404 } }),
  removeItems: oc
    .route({
      method: 'POST',
      path: '/{collectionId}/items/remove',
      description:
        "Takes items out of the collection. They stay in the album. IDs that aren't the collection's items are skipped.",
    })
    .input(
      z.object({
        params: collectionParams,
        body: z.object({ itemIds: itemIdsSchema.min(1) }),
      }),
    )
    .output(
      z.object({
        /** How many of them were in the collection, and aren't now. */
        removed: z.number().int(),
      }),
    )
    .errors({ not_found: { status: 404 } }),
};
