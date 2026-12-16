import { z } from 'zod';

import { albumErrorSchema } from '@libs/photos-library-contracts';

import { c } from '../contract';

/**
 * - `owner`: made the album; adds and removes its members, and can delete any of its items.
 * - `member`: sees the album, uploads into it, edits it, and deletes the items they uploaded.
 */
export const ALBUM_ROLES = ['owner', 'member'] as const;
export const albumRoleSchema = z.enum(ALBUM_ROLES);
export type AlbumRole = z.infer<typeof albumRoleSchema>;

export const albumMemberSchema = z.object({
  /** Their Convex user ID. */
  userId: z.string(),
  role: albumRoleSchema,
  /** Epoch milliseconds. */
  addedAt: z.number(),
});
export type AlbumMember = z.infer<typeof albumMemberSchema>;

const memberParams = z.object({
  albumId: z.string(),
  userId: z.string().min(1),
});

/**
 * Who an album is shared with, for a signed-in user who can see it. Errors are `albumErrorSchema`:
 * `not_found` for an album the caller can't see, `not_owner` for what only its owner can do, and
 * `owner` for removing its owner.
 */
export const membersRoutes = c.router({
  members: {
    method: 'GET',
    path: '/:albumId/members',
    description: "The album's owner and members, owner first.",
    pathParams: z.object({ albumId: z.string() }),
    responses: { 200: z.array(albumMemberSchema), 404: albumErrorSchema },
  },
  addMember: {
    method: 'PUT',
    path: '/:albumId/members/:userId',
    description:
      'Shares the album with someone, by their user ID. Only its owner can. Adding someone already there changes nothing.',
    pathParams: memberParams,
    body: c.noBody(),
    responses: {
      200: albumMemberSchema,
      403: albumErrorSchema,
      404: albumErrorSchema,
    },
  },
  removeMember: {
    method: 'DELETE',
    path: '/:albumId/members/:userId',
    description:
      'Stops sharing the album with a member. Its owner can remove anyone but themselves; a member can remove themselves (leave).',
    pathParams: memberParams,
    body: c.noBody(),
    responses: {
      204: c.noBody(),
      403: albumErrorSchema,
      404: albumErrorSchema,
      409: albumErrorSchema,
    },
  },
});
