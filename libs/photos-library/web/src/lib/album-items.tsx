'use client';

import { ArrowLeftIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  isNotFound,
  useAlbum,
  useAlbumItems,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Spinner,
} from '@libs/web-ui';

import { AlbumDateButton } from './album-date';
import { useWatchAlbum } from './album-live';
import { ItemGrid, ItemGridSkeleton, NoSuchPage, PageLinks } from './item-grid';
import { albumHref, itemHref } from './paths';
import { usePhotosLibrary } from './photos-library-context';
import { SelectButton, SelectionBar } from './selection-bar';
import { UploadButton } from './upload/upload-button';

/**
 * A page of an album's items, oldest first. Opening an item stays on this page: `@modal/(.)[itemId]`
 * shows it over the grid, so closing it comes straight back to the same scroll position. Items can be
 * selected, across pages, when the app has something to do with them (`selectionActions`).
 */
export function AlbumItems({ slug, page }: { slug: string; page: number }) {
  const router = useRouter();
  const { basePath, Mark, albumActions, selectionActions } = usePhotosLibrary();
  const { data: album, error } = useAlbum(slug);
  useWatchAlbum(album?.id);
  const items = useAlbumItems(album?.id, page);
  const selection = useItemSelection();
  const [changingPage, startChangingPage] = useTransition();
  const [leaving, setLeaving] = useState(false);

  // album/error.tsx offers to try again.
  if (error) throw error;
  // Its items are gone when the album is, which its own query is about to say.
  if (items.error && !isNotFound(items.error)) throw items.error;
  if (album === undefined || (album === null && leaving)) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (album === null) {
    return (
      <Empty className="py-24">
        <EmptyHeader>
          <EmptyMedia>
            <Mark className="h-12 w-auto text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle className="font-display text-xl font-semibold">
            There&apos;s no album here
          </EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Link href={basePath} className={buttonVariants({ variant: 'link' })}>
            All albums
          </Link>
        </EmptyContent>
      </Empty>
    );
  }

  const dates = formatDateRange(album.startAt, album.endAt);
  const result = items.data;
  const pageItems = result?.items ?? [];

  const onRemoved = (count: number) => {
    selection.end();
    if (!result) return;
    // The last pages may have gone with them.
    const pageCount = Math.ceil((result.total - count) / result.pageSize);
    if (pageCount >= 1 && page > pageCount) {
      startChangingPage(() =>
        router.replace(albumHref(basePath, slug, pageCount)),
      );
    }
  };

  return (
    <>
      <header className="mb-6">
        <Link
          href={basePath}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeftIcon className="size-4" />
          All albums
        </Link>
        {/* The buttons go under the title when they'd leave it too little room. */}
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="flex-1 basis-32 font-display text-3xl font-semibold text-balance sm:text-4xl">
            {displayTitle(album.title)}
          </h1>
          <div className="mt-0.5 flex max-w-full shrink-0 flex-wrap gap-2 sm:mt-1.5">
            {selectionActions && album.itemCount > 0 && (
              <SelectButton selection={selection} />
            )}
            {albumActions?.(album, { setLeaving })}
            <AlbumDateButton album={album} />
            <UploadButton
              album={{ id: album.id, title: displayTitle(album.title) }}
            />
          </div>
        </div>
        {album.itemCount > 0 && (
          <p className="mt-1 text-muted-foreground">
            {[dates, formatCount(album.itemCount, 'item')]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </header>

      {result?.total === 0 && (
        <Empty className="py-24">
          <EmptyHeader>
            <EmptyMedia>
              <Mark className="h-12 w-auto text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle className="font-display text-xl font-semibold">
              Nothing here yet!
            </EmptyTitle>
            <EmptyDescription className="text-base">
              Upload photos and videos to get this album started.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {result &&
        result.total > 0 &&
        page > result.pageCount &&
        !changingPage && (
          <NoSuchPage
            page={page}
            lastPageHref={albumHref(basePath, slug, result.pageCount)}
          />
        )}

      {selection.active && (
        <SelectionBar selection={selection} pageItems={pageItems}>
          {selectionActions?.({ album, items: selection.items, onRemoved })}
        </SelectionBar>
      )}

      {result ? (
        <ItemGrid
          items={pageItems}
          selection={selection}
          hrefFor={(item) => itemHref(basePath, slug, item.id)}
          stale={items.isPlaceholderData}
        />
      ) : (
        <ItemGridSkeleton />
      )}

      {result && result.pageCount > 1 && (
        <PageLinks
          page={page}
          pageCount={result.pageCount}
          hrefFor={(n) => albumHref(basePath, slug, n)}
        />
      )}
    </>
  );
}
