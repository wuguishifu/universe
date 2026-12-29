import { and, eq, inArray, sql } from 'drizzle-orm';

import {
  isUuid,
  type PhotosLibraryOptions,
  type Tx,
} from '@libs/photos-library-core';
import {
  albumItems,
  albums,
  collectionItems,
  collections,
  collectionUploads,
} from '@projects/memories-db-schema';

/**
 * Puts items of an album in one of its collections, out of any other of the album's. IDs that aren't
 * the album's items are skipped. Returns how many weren't in it before. Lock the album first.
 */
export async function putInCollection(
  tx: Tx,
  { id: collectionId, albumId }: { id: string; albumId: string },
  itemIds: string[],
): Promise<number> {
  const ids = itemIds.filter(isUuid);
  if (ids.length === 0) return 0;
  const inAlbum = await tx
    .select({ itemId: albumItems.itemId })
    .from(albumItems)
    .where(
      and(eq(albumItems.albumId, albumId), inArray(albumItems.itemId, ids)),
    );
  if (inAlbum.length === 0) return 0;
  const rows = await tx
    .insert(collectionItems)
    .values(inAlbum.map(({ itemId }) => ({ albumId, itemId, collectionId })))
    .onConflictDoUpdate({
      target: [collectionItems.albumId, collectionItems.itemId],
      set: { collectionId },
      setWhere: sql`${collectionItems.collectionId} <> ${collectionId}`,
    })
    .returning({ itemId: collectionItems.itemId });
  return rows.length;
}

/** Notes that an upload into an album is for one of its collections, unless that's gone. */
export async function noteCollectionUpload(
  tx: Tx,
  uploadId: string,
  collectionId: string,
): Promise<void> {
  const [collection] = await tx
    .select({ id: collections.id })
    .from(collections)
    .where(eq(collections.id, collectionId))
    .for('key share');
  if (!collection) return;
  await tx.insert(collectionUploads).values({ uploadId, collectionId });
}

/** Puts an upload's item in the collection it was for, if any (see the library's `uploadPlaced`). */
export const placeCollectionUpload: NonNullable<
  PhotosLibraryOptions['uploadPlaced']
> = async (tx, { uploadId, albumId, itemId }) => {
  const find = () =>
    tx
      .select({ id: collections.id, albumId: collections.albumId })
      .from(collectionUploads)
      .innerJoin(
        collections,
        eq(collections.id, collectionUploads.collectionId),
      )
      .where(
        and(
          eq(collectionUploads.uploadId, uploadId),
          eq(collections.albumId, albumId),
        ),
      );
  if ((await find()).length === 0) return false;
  await tx
    .select({ id: albums.id })
    .from(albums)
    .where(eq(albums.id, albumId))
    .for('no key update');
  // Asked again: the collection could have been deleted while this waited for the lock.
  const [collection] = await find();
  if (!collection) return false;
  await tx
    .delete(collectionUploads)
    .where(eq(collectionUploads.uploadId, uploadId));
  return (await putInCollection(tx, collection, [itemId])) > 0;
};
