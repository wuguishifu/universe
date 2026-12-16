import { and, eq, sql } from 'drizzle-orm';

import type { AlbumAccess } from '@libs/photos-library-core';
import { albumMembers, albums } from '@projects/memories-db-schema';

/**
 * Shared albums: someone sees an album they own or were added to (`album_members`), and owns the
 * albums they make.
 */
export const memoriesAlbumAccess: AlbumAccess = {
  visibleTo: (userId) =>
    sql`exists (select 1 from ${albumMembers} where ${and(
      eq(albumMembers.albumId, albums.id),
      eq(albumMembers.userId, userId),
    )})`,
  ownedBy: (userId) =>
    sql`exists (select 1 from ${albumMembers} where ${and(
      eq(albumMembers.albumId, albums.id),
      eq(albumMembers.userId, userId),
      eq(albumMembers.role, 'owner'),
    )})`,
  created: async (tx, albumId, userId) => {
    await tx.insert(albumMembers).values({ albumId, userId, role: 'owner' });
  },
};
