import { z } from 'zod';

import { oc } from '../contract';

/** Most items one `addItems` call takes. */
export const MAX_ADD_ITEMS = 1000;
/** Most items one `deleteItems` call takes. */
export const MAX_DELETE_ITEMS = 1000;
/** Most items one `removeItems` call takes. */
export const MAX_REMOVE_ITEMS = 1000;
/** Most items one `moveItems` call takes. */
export const MAX_MOVE_ITEMS = 1000;

/** Changing an album's items, for a signed-in user who can see it. */
export const albumItemsRoutes = {
  addItems: oc
    .route({
      method: 'POST',
      path: '/{albumId}/items/add',
      description:
        "Adds items the caller uploaded to the album, for everyone it's shared with. Any other albums they're in keep them. IDs that aren't items are skipped, and a file the album already has isn't added (`duplicates`). If one isn't the caller's, none are added (`not_uploader`). `not_found` for an album the caller can't see.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        body: z.object({
          itemIds: z.array(z.string().min(1)).min(1).max(MAX_ADD_ITEMS),
        }),
      }),
    )
    .output(
      z.object({
        /** How many of them are in the album now, and weren't. */
        added: z.number().int(),
        /** The items not added because the album has them, or the same file, already. */
        duplicates: z.array(z.string()),
      }),
    )
    .errors({ not_uploader: { status: 403 }, not_found: { status: 404 } }),
  deleteItems: oc
    .route({
      method: 'POST',
      path: '/{albumId}/items/delete',
      description:
        "Deletes items of the album for good, from every album they're in. They're gone once this answers, and their files are deleted after. IDs that aren't the album's items (deleted already, say) are skipped. Only whoever uploaded an item can delete it: if one isn't the caller's, none are deleted (`not_uploader`). `not_found` for an album the caller can't see.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        body: z.object({
          itemIds: z.array(z.string().min(1)).min(1).max(MAX_DELETE_ITEMS),
        }),
      }),
    )
    .output(
      z.object({
        /** How many of them were the album's items, and are gone now. */
        deleted: z.number().int(),
      }),
    )
    .errors({ not_uploader: { status: 403 }, not_found: { status: 404 } }),
  removeItems: oc
    .route({
      method: 'POST',
      path: '/{albumId}/items/remove',
      description:
        "Takes items out of the album, for everyone it's shared with. They aren't deleted: they stay in any other albums, and stay their uploader's. IDs that aren't the album's items are skipped. The album's owner can take out any item, and anyone else only what they uploaded: if one isn't theirs, none are taken out (`not_uploader`). `not_found` for an album the caller can't see.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        body: z.object({
          itemIds: z.array(z.string().min(1)).min(1).max(MAX_REMOVE_ITEMS),
        }),
      }),
    )
    .output(
      z.object({
        /** How many of them were the album's items, and aren't now. */
        removed: z.number().int(),
      }),
    )
    .errors({ not_uploader: { status: 403 }, not_found: { status: 404 } }),
  moveItems: oc
    .route({
      method: 'POST',
      path: '/{albumId}/items/move',
      description:
        "Moves items to another album the caller can see. They leave this one for everyone it's shared with, and show up for everyone in the other. IDs that aren't the album's items are skipped, and a file the other album already has stays here (`duplicates`). Any other albums they're in keep them. Only whoever uploaded an item can move it: if one isn't the caller's, none are moved (`not_uploader`). `not_found` for either album if the caller can't see it, `same_album` if they're the same.",
    })
    .input(
      z.object({
        params: z.object({ albumId: z.string() }),
        body: z.object({
          itemIds: z.array(z.string().min(1)).min(1).max(MAX_MOVE_ITEMS),
          toAlbumId: z.string().min(1),
        }),
      }),
    )
    .output(
      z.object({
        /** How many of them are in the other album now. */
        moved: z.number().int(),
        /** The items still here because the other album has the same file. */
        duplicates: z.array(z.string()),
      }),
    )
    .errors({
      same_album: { status: 400 },
      not_uploader: { status: 403 },
      not_found: { status: 404 },
    }),
};
