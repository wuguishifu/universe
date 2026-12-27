import { z } from 'zod';

import { oc } from '../contract';

/**
 * - `owner`: made the album; adds and removes its members, takes out any of its items, and deletes it.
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
 * Who an album is shared with, for a signed-in user who can see it. Errors:
 * `not_found` for an album the caller can't see, `not_owner` for what only its owner can do, and
 * `owner` for removing its owner.
 */
export const membersRoutes = {
  members: oc
    .route({
      method: 'GET',
      path: '/{albumId}/members',
      description: "The album's owner and members, owner first.",
    })
    .input(z.object({ params: z.object({ albumId: z.string() }) }))
    .output(z.array(albumMemberSchema))
    .errors({ not_found: { status: 404 } }),
  addMember: oc
    .route({
      method: 'PUT',
      path: '/{albumId}/members/{userId}',
      description:
        'Shares the album with someone, by their user ID. Only its owner can. Adding someone already there changes nothing.',
    })
    .input(z.object({ params: memberParams }))
    .output(albumMemberSchema)
    .errors({ not_owner: { status: 403 }, not_found: { status: 404 } }),
  removeMember: oc
    .route({
      method: 'DELETE',
      path: '/{albumId}/members/{userId}',
      successStatus: 204,
      description:
        'Stops sharing the album with a member. Its owner can remove anyone but themselves; a member can remove themselves (leave).',
    })
    .input(z.object({ params: memberParams }))
    .output(z.void())
    .errors({
      not_owner: { status: 403 },
      not_found: { status: 404 },
      owner: { status: 409 },
    }),
};
