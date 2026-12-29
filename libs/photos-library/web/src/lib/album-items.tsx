'use client';

import { isNotFound, useAlbumItems } from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { AlbumFrame } from './album-frame';
import { ItemGrid } from './item-grid';
import { PagedList } from './paged-list';
import { albumHref, itemHref } from './paths';
import { usePhotosLibrary } from './photos-library-context';

/** What an album with nothing in it says. */
export const EMPTY_ALBUM = {
  title: 'Nothing here yet!',
  description: 'Upload photos and videos to get this album started.',
};

/**
 * A page of an album's items, oldest first. Opening an item stays on this page: `@modal/(.)[itemId]`
 * shows it over the grid, so closing it comes straight back to the same scroll position.
 */
export function AlbumItems({ slug, page }: { slug: string; page: number }) {
  return (
    <AlbumFrame slug={slug}>
      {(album) => <ItemsPage album={album} page={page} />}
    </AlbumFrame>
  );
}

function ItemsPage({ album, page }: { album: Album; page: number }) {
  const { basePath } = usePhotosLibrary();
  const { data, error, isPlaceholderData } = useAlbumItems(album.id, page);
  // Its items are gone when the album is, which its own query is about to say.
  if (error && !isNotFound(error)) throw error;

  return (
    <PagedList
      list={data}
      page={page}
      hrefFor={(n) => albumHref(basePath, album.slug, n)}
      empty={EMPTY_ALBUM}
    >
      <ItemGrid
        items={data?.items ?? []}
        hrefFor={(item) => itemHref(basePath, album.slug, item.id)}
        stale={isPlaceholderData}
      />
    </PagedList>
  );
}
