'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';

import type { ItemSelection } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@libs/web-ui';

import { ItemGridSkeleton, NoSuchPage, PageLinks } from './item-grid';
import { type SelectedItems, usePhotosLibrary } from './photos-library-context';
import { SelectionBar } from './selection-bar';

/**
 * Everything around a page of a grid (`children`): the selection's bar, links to the other pages, and
 * what shows while it loads, when there's nothing in it, or past its end.
 */
export function PagedList({
  list,
  page,
  pageItems = [],
  selection,
  selectionActions,
  hrefFor,
  empty,
  children,
}: {
  /** Undefined while it loads. */
  list: { pageCount: number; pageSize: number; total: number } | undefined;
  /** The page asked for, from 1. */
  page: number;
  /** The page's items, for selecting them all. */
  pageItems?: readonly AlbumItemSummary[];
  /** Without it nothing can be selected. */
  selection?: ItemSelection;
  /**
   * Buttons for what's selected. `onRemoved` takes how many of the list's things have left it, not
   * counting any it's been refetched without.
   */
  selectionActions?: (selected: Omit<SelectedItems, 'album'>) => ReactNode;
  hrefFor: (page: number) => string;
  empty: { title: string; description: string };
  children: ReactNode;
}) {
  const router = useRouter();
  const { Mark } = usePhotosLibrary();

  /** Whether anything has been removed here: the page may be past the end because of that. */
  const [removed, setRemoved] = useState(false);

  const goBackTo = useEffectEvent((lastPage: number) =>
    router.replace(hrefFor(lastPage)),
  );
  // An empty list has no pages, but it's shown on the first.
  const lastPage = Math.max(1, list?.pageCount ?? 1);
  const isPastEnd = list !== undefined && page > lastPage;
  useEffect(() => {
    if (removed && isPastEnd) goBackTo(lastPage);
  }, [removed, isPastEnd, lastPage]);

  const onRemoved = (count: number) => {
    selection?.end();
    setRemoved(true);
    if (!list) return;
    // The last pages may have gone with them. This doesn't wait for the list to be refetched; if
    // others changed it too, the effect goes by what it has then.
    const pagesLeft = Math.ceil((list.total - count) / list.pageSize);
    const lastLeft = Math.max(1, pagesLeft);
    if (page > lastLeft) router.replace(hrefFor(lastLeft));
  };

  return (
    <>
      {list?.total === 0 && (
        <Empty className="py-24">
          <EmptyHeader>
            <EmptyMedia>
              <Mark className="h-12 w-auto text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle className="font-display text-xl font-semibold">
              {empty.title}
            </EmptyTitle>
            <EmptyDescription className="text-base">
              {empty.description}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {isPastEnd && list.total > 0 && !removed && (
        <NoSuchPage page={page} lastPageHref={hrefFor(lastPage)} />
      )}

      {selection?.active && (
        <SelectionBar selection={selection} pageItems={pageItems}>
          {selectionActions?.({ items: selection.items, onRemoved })}
        </SelectionBar>
      )}

      {list ? children : <ItemGridSkeleton />}

      {list && list.pageCount > 1 && (
        <PageLinks page={page} pageCount={list.pageCount} hrefFor={hrefFor} />
      )}
    </>
  );
}
