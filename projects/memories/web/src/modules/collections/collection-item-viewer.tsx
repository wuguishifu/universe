'use client';

import { ItemLightbox, useWatchAlbum } from '@libs/photos-library-web';
import { useCollectionItem } from '@projects/memories-client';

import { collectionHref, collectionItemHref } from './paths';

/** One of a collection's items, full screen, going through the collection's others. */
export function CollectionItemViewer({
  collectionId,
  itemId,
  mode,
}: {
  collectionId: string;
  itemId: string;
  mode: 'modal' | 'page';
}) {
  const { data: item, error } = useCollectionItem(collectionId, itemId);
  // As a page there's no grid watching the album.
  useWatchAlbum(mode === 'page' ? (item?.albumId ?? undefined) : undefined);
  // collections/error.tsx offers to try again.
  if (error) throw error;
  return (
    <ItemLightbox
      item={item}
      mode={mode}
      back={{
        href: collectionHref(collectionId, item?.page),
        label: 'Back to the collection',
      }}
      hrefFor={(id) => collectionItemHref(collectionId, id)}
    />
  );
}
