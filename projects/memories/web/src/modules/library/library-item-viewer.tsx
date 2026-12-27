'use client';

import Link from 'next/link';
import { Fragment } from 'react';

import { displayTitle } from '@libs/photos-library-client';
import { albumHref, ItemLightbox } from '@libs/photos-library-web';
import { threadTitle, useLibraryItem } from '@projects/memories-client';

import { ALBUMS_PATH } from '../albums/paths';
import { threadHref } from '../threads/paths';

import { libraryHref, libraryItemHref } from './paths';

/** One of the user's items, full screen, with links to the albums and threads it's in. */
export function LibraryItemViewer({
  itemId,
  unfiled,
  mode,
}: {
  itemId: string;
  unfiled: boolean;
  mode: 'modal' | 'page';
}) {
  const { data: item, error } = useLibraryItem(itemId, { unfiled });
  // library/error.tsx offers to try again.
  if (error) throw error;
  const places = item
    ? [
        ...item.albums.map((album) => ({
          id: album.id,
          href: albumHref(ALBUMS_PATH, album.slug),
          title: displayTitle(album.title),
        })),
        ...item.threads.map((thread) => ({
          id: thread.id,
          href: threadHref(thread.id),
          title: threadTitle({ ...thread, people: [] }),
        })),
      ]
    : [];
  return (
    <ItemLightbox
      item={item}
      mode={mode}
      back={{
        href: libraryHref({ unfiled, page: item?.page }),
        label: 'Back to your library',
      }}
      hrefFor={(id) => libraryItemHref(id, { unfiled })}
    >
      {item && (
        <p className="truncate text-xs text-muted-foreground">
          {places.length === 0 ? 'Not in an album or thread' : 'In '}
          {places.map(({ id, href, title }, i) => (
            <Fragment key={id}>
              {i > 0 && ', '}
              <Link
                href={href}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {title}
              </Link>
            </Fragment>
          ))}
        </p>
      )}
    </ItemLightbox>
  );
}
