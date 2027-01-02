'use client';

import {
  useAlbumTimeline,
  useItemSelection,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { AlbumFrame } from './album-frame';
import { EmptyList } from './empty-list';
import { itemHref } from './paths';
import { usePhotosLibrary } from './photos-library-context';
import { Timeline } from './timeline/timeline';

/**
 * All of an album, newest first. Opening an item stays on this page: `@modal/(.)[itemId]` shows it over
 * the grid, so closing it comes straight back to the same scroll position.
 */
export function AlbumItems({ slug }: { slug: string }) {
  return (
    <AlbumFrame slug={slug}>{(album) => <AllItems album={album} />}</AlbumFrame>
  );
}

function AllItems({ album }: { album: Album }) {
  const { basePath } = usePhotosLibrary();
  const source = useAlbumTimeline(album.id);
  // Never started: there's nothing to do with what's selected.
  const selection = useItemSelection();
  return (
    <Timeline
      key={album.id}
      source={source}
      selection={selection}
      selectable={false}
      hrefFor={(item) => itemHref(basePath, album.slug, item.id)}
      empty={<EmptyList />}
    />
  );
}
