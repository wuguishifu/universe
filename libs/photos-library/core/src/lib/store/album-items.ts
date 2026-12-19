import { and, asc, eq, inArray } from 'drizzle-orm';

import type { LibraryTables } from '../tables';

import type { Db, Tx } from './db';

/** The albums that have any of these items. */
export async function albumsOf(
  { albumItems }: LibraryTables,
  db: Db,
  itemIds: string[],
): Promise<string[]> {
  if (itemIds.length === 0) return [];
  const rows = await db
    .selectDistinct({ albumId: albumItems.albumId })
    .from(albumItems)
    .where(inArray(albumItems.itemId, itemIds));
  return rows.map((row) => row.albumId);
}

/**
 * Locks albums before changing what's in them, so two changes to one album take turns and each sees
 * what the other did. In order, and after locking any items, as everything does: otherwise two of
 * them could deadlock.
 */
export async function lockAlbums(
  { albums }: LibraryTables,
  tx: Tx,
  albumIds: string[],
): Promise<void> {
  await tx
    .select({ id: albums.id })
    .from(albums)
    .where(inArray(albums.id, albumIds))
    .orderBy(asc(albums.id))
    .for('no key update');
}

/** Takes items out of an album, and its cover off if it was one of them. Lock the album first. */
export async function takeOut(
  { albums, albumItems }: LibraryTables,
  tx: Tx,
  albumId: string,
  itemIds: string[],
): Promise<void> {
  await tx
    .delete(albumItems)
    .where(
      and(eq(albumItems.albumId, albumId), inArray(albumItems.itemId, itemIds)),
    );
  // An album's cover is one of its own items.
  await tx
    .update(albums)
    .set({ coverItemId: null })
    .where(and(eq(albums.id, albumId), inArray(albums.coverItemId, itemIds)));
}
