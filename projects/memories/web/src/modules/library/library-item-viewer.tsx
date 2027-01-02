'use client';

import Link from 'next/link';
import { Fragment } from 'react';

import { displayTitle } from '@libs/photos-library-client';
import { albumHref, ItemLightbox } from '@libs/photos-library-web';
import { useLibraryItem } from '@projects/memories-client';

import { ALBUMS_PATH } from '../albums/paths';
import { FavoriteButton } from '../favorites/favorite-button';

import {
  filterOf,
  libraryHref,
  libraryItemHref,
  type LibraryView,
} from './paths';

/** One of the user's items, full screen, with links to the albums it's in. */
export function LibraryItemViewer({
  itemId,
  view,
  mode,
}: {
  itemId: string;
  view: LibraryView;
  mode: 'modal' | 'page';
}) {
  const { data: item, error } = useLibraryItem(itemId, filterOf(view));
  // library/error.tsx offers to try again.
  if (error) throw error;
  return (
    <ItemLightbox
      item={item}
      mode={mode}
      back={{
        href: libraryHref(view),
        label:
          view === 'favorites' ? 'Back to favorites' : 'Back to your library',
      }}
      hrefFor={(id) => libraryItemHref(id, view)}
      buttons={item && <FavoriteButton item={item} />}
    >
      {item && (
        <p className="truncate text-xs text-muted-foreground">
          {item.albums.length === 0 ? 'Not in an album' : 'In '}
          {item.albums.map((album, i) => (
            <Fragment key={album.id}>
              {i > 0 && ', '}
              <Link
                href={albumHref(ALBUMS_PATH, album.slug)}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {displayTitle(album.title)}
              </Link>
            </Fragment>
          ))}
        </p>
      )}
    </ItemLightbox>
  );
}
