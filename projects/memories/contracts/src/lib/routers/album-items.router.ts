import { z } from 'zod';

import { albumErrorSchema } from '@libs/photos-library-contracts';

import { c } from '../contract';

/** Most items one `deleteItems` call takes. */
export const MAX_DELETE_ITEMS = 1000;
/** Most items one `moveItems` call takes. */
export const MAX_MOVE_ITEMS = 1000;

/** Changing an album's items, for a signed-in user who can see it. */
export const albumItemsRoutes = c.router({
  deleteItems: {
    method: 'POST',
    path: '/:albumId/items/delete',
    description:
      "Deletes items from the album for good, for everyone it's shared with. They're gone once this answers, and their files are deleted after. IDs that aren't the album's items (deleted already, say) are skipped. The album's owner can delete any item, and anyone else only what they uploaded: if one isn't theirs, none are deleted (`not_uploader`). `not_found` for an album the caller can't see.",
    pathParams: z.object({ albumId: z.string() }),
    body: z.object({
      itemIds: z.array(z.string().min(1)).min(1).max(MAX_DELETE_ITEMS),
    }),
    responses: {
      200: z.object({
        /** How many of them were the album's items, and are gone now. */
        deleted: z.number().int(),
      }),
      403: albumErrorSchema,
      404: albumErrorSchema,
    },
  },
  moveItems: {
    method: 'POST',
    path: '/:albumId/items/move',
    description:
      "Moves items to another album the caller can see. They leave this one for everyone it's shared with, and show up for everyone in the other. IDs that aren't the album's items are skipped, and a file the other album already has stays here (`duplicates`). The album's owner can move any item, and anyone else only what they uploaded: if one isn't theirs, none are moved (`not_uploader`). `not_found` for either album if the caller can't see it, `same_album` if they're the same.",
    pathParams: z.object({ albumId: z.string() }),
    body: z.object({
      itemIds: z.array(z.string().min(1)).min(1).max(MAX_MOVE_ITEMS),
      toAlbumId: z.string().min(1),
    }),
    responses: {
      200: z.object({
        /** How many of them are in the other album now. */
        moved: z.number().int(),
        /** The items still here because the other album has the same file. */
        duplicates: z.array(z.string()),
      }),
      400: albumErrorSchema,
      403: albumErrorSchema,
      404: albumErrorSchema,
    },
  },
});
