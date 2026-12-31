'use client';

import { useAlbum, useAlbumItem } from '@libs/photos-library-client';
import { ItemLightbox, useWatchAlbum } from '@libs/photos-library-web';
import { useEntryItem } from '@projects/memories-client';

import { FavoriteButton } from '../favorites/favorite-button';

import { albumItemHref, type AlbumView, albumViewHref } from './paths';

/**
 * An album's item, full screen, going through the others as the grid it's from shows them: past
 * collections, or with `all`, every item.
 */
export function AlbumItemViewer({
  slug,
  itemId,
  all,
  mode,
}: AlbumView & { slug: string; itemId: string; mode: 'modal' | 'page' }) {
  const album = useAlbum(slug);
  const everyItem = useAlbumItem(itemId, slug, { enabled: all });
  const entry = useEntryItem(album.data?.id, itemId, { enabled: !all });
  const shown = all ? everyItem : entry;
  // As a page there's no grid watching the album.
  useWatchAlbum(mode === 'page' ? album.data?.id : undefined);

  // albums/error.tsx offers to try again.
  const error = album.error ?? shown.error;
  if (error) throw error;
  const item = album.data === null ? null : shown.data;
  return (
    <ItemLightbox
      item={item}
      mode={mode}
      back={{
        href: albumViewHref(slug, { all }),
        label: 'Back to the album',
      }}
      hrefFor={(id) => albumItemHref(slug, id, { all })}
      buttons={item && <FavoriteButton item={item} />}
    />
  );
}
