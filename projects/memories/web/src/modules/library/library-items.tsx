'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import {
  formatCount,
  formatMonth,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  ItemGrid,
  ItemGridSkeleton,
  NoSuchPage,
  PageLinks,
  SelectButton,
  SelectionBar,
  UploadButton,
} from '@libs/photos-library-web';
import {
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@libs/web-ui';
import { byMonth, useLibraryItems } from '@projects/memories-client';

import { MemoriesMark } from '../brand/mark';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';
import { AddToThreadButton } from '../threads/add-to-thread-button';

import { libraryHref, libraryItemHref } from './paths';

/**
 * A page of everything the user uploaded, newest first, by month; or with `unfiled`, only what's in no
 * album or thread. Opening an item shows it over the grid, as an album's does.
 */
export function LibraryItems({
  unfiled,
  page,
}: {
  unfiled: boolean;
  page: number;
}) {
  const router = useRouter();
  const {
    data: result,
    error,
    isPlaceholderData,
  } = useLibraryItems(page, {
    unfiled,
  });
  const selection = useItemSelection();
  const [changingPage, startChangingPage] = useTransition();

  // library/error.tsx offers to try again.
  if (error) throw error;

  const pageItems = result?.items ?? [];

  /** Once some have left the list, with how many. */
  const onRemoved = (count: number) => {
    selection.end();
    if (!result) return;
    // The last pages may have gone with them.
    const pageCount = Math.ceil((result.total - count) / result.pageSize);
    if (pageCount >= 1 && page > pageCount) {
      startChangingPage(() =>
        router.replace(libraryHref({ unfiled, page: pageCount })),
      );
    }
  };

  return (
    <>
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="flex-1 basis-32 font-display text-3xl font-semibold tracking-tight">
            Library
          </h1>
          <div className="flex shrink-0 flex-wrap gap-2">
            {result && result.total > 0 && (
              <SelectButton selection={selection} />
            )}
            <UploadButton album={null} />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Tabs
            value={unfiled ? 'unfiled' : 'all'}
            onValueChange={(value) => {
              // What's selected may not be in the other list.
              selection.end();
              router.push(libraryHref({ unfiled: value === 'unfiled' }));
            }}
          >
            <TabsList>
              <TabsTrigger value="all">Everything</TabsTrigger>
              <TabsTrigger value="unfiled">
                Not in an album or thread
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {result && result.total > 0 && (
            <p className="text-muted-foreground">
              {formatCount(result.total, 'item')}
            </p>
          )}
        </div>
      </header>

      {result?.total === 0 && <NothingHere unfiled={unfiled} />}
      {result &&
        result.total > 0 &&
        page > result.pageCount &&
        !changingPage && (
          <NoSuchPage
            page={page}
            lastPageHref={libraryHref({ unfiled, page: result.pageCount })}
          />
        )}

      {selection.active && (
        <SelectionBar selection={selection} pageItems={pageItems}>
          <AddToThreadButton
            items={selection.items}
            // They only leave the list of what's in no album or thread.
            onAdded={(count) => onRemoved(unfiled ? count : 0)}
          />
          <AddItemsButton
            album={null}
            items={selection.items}
            onAdded={(count) => onRemoved(unfiled ? count : 0)}
          />
          <DeleteItemsButton
            album={null}
            items={selection.items}
            onRemoved={onRemoved}
          />
        </SelectionBar>
      )}

      {result ? (
        <div className="space-y-8">
          {byMonth(pageItems, (item) => item.takenAt).map((month) => (
            <section key={month.key} aria-labelledby={`month-${month.key}`}>
              <h2
                id={`month-${month.key}`}
                className="mb-3 font-display text-lg font-semibold"
              >
                {formatMonth(month.date)}
              </h2>
              <ItemGrid
                items={month.items}
                pageItems={pageItems}
                selection={selection}
                hrefFor={(item) => libraryItemHref(item.id, { unfiled })}
                stale={isPlaceholderData}
              />
            </section>
          ))}
        </div>
      ) : (
        <ItemGridSkeleton />
      )}

      {result && result.pageCount > 1 && (
        <PageLinks
          page={page}
          pageCount={result.pageCount}
          hrefFor={(n) => libraryHref({ unfiled, page: n })}
        />
      )}
    </>
  );
}

function NothingHere({ unfiled }: { unfiled: boolean }) {
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyMedia>
          <MemoriesMark className="h-12 w-auto text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle className="font-display text-xl font-semibold">
          {unfiled
            ? 'Everything is in an album or thread'
            : 'Nothing here yet!'}
        </EmptyTitle>
        <EmptyDescription className="text-base">
          {unfiled
            ? "Anything you upload here that isn't in an album or thread shows up in this list."
            : 'Upload photos and videos here, then put them in albums and threads whenever you like. Only you can see your library.'}
        </EmptyDescription>
      </EmptyHeader>
      {unfiled && (
        <EmptyContent>
          <Link
            href={libraryHref({ unfiled: false })}
            className={buttonVariants({ variant: 'link' })}
          >
            See everything
          </Link>
        </EmptyContent>
      )}
    </Empty>
  );
}
