'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';

import {
  formatCount,
  timelineMonths,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  FloatingBar,
  FloatingSelectButton,
  SelectionBar,
  Timeline,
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
} from '@libs/web-ui';
import { useLibraryTimeline } from '@projects/memories-client';

import { MemoriesMark } from '../brand/mark';
import { FavoriteItemsButton } from '../favorites/favorite-items-button';
import { useFavoriteMark } from '../favorites/use-favorite-mark';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';

import { LibraryMenu } from './library-menu';
import {
  filterOf,
  libraryHref,
  libraryItemHref,
  type LibraryView,
} from './paths';

/**
 * Everything the user uploaded, newest first, by month; or only their favorites, or what's in no album.
 * Opening an item shows it over the grid, as an album's does.
 */
export function LibraryItems({ view }: { view: LibraryView }) {
  const source = useLibraryTimeline(filterOf(view));
  const { data } = useQuery(timelineMonths(source));
  const total = data?.months.reduce((sum, { count }) => sum + count, 0);
  const selection = useItemSelection();
  const renderMark = useFavoriteMark();

  return (
    <>
      {!selection.active && (
        <FloatingBar>
          {/* What's uploaded wouldn't show up among the favorites. */}
          {view !== 'favorites' && <LibraryMenu view={view} />}
          {total !== 0 && (
            <FloatingSelectButton selection={selection} disabled={!total} />
          )}
        </FloatingBar>
      )}

      {/* Beside the buttons. */}
      <header className="mb-6 pr-42">
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          {view === 'favorites' ? 'Favorites' : 'Library'}
        </h1>
        {!!total && (
          <p className="mt-1 text-muted-foreground">
            {view === 'unfiled' && 'Not in an album · '}
            {formatCount(total, 'item')}
          </p>
        )}
      </header>

      {selection.active && (
        <SelectionBar selection={selection}>
          <FavoriteItemsButton items={selection.items} onDone={selection.end} />
          <AddItemsButton
            album={null}
            items={selection.items}
            onAdded={selection.end}
          />
          <DeleteItemsButton
            album={null}
            items={selection.items}
            onRemoved={selection.end}
          />
        </SelectionBar>
      )}

      <Timeline
        key={view}
        source={source}
        selection={selection}
        hrefFor={(item) => libraryItemHref(item.id, view)}
        // Everything there is one.
        renderMark={view === 'favorites' ? undefined : renderMark}
        empty={<NothingHere view={view} />}
      />
    </>
  );
}

const NOTHING_HERE: Record<LibraryView, { title: string; body: string }> = {
  all: {
    title: 'Nothing here yet!',
    body: 'Upload photos and videos here, then add them to albums whenever you like. Only you can see your library.',
  },
  favorites: {
    title: 'No favorites yet',
    body: 'Open something you uploaded and click its heart, or select a few and choose Favorite. Only you can see your favorites.',
  },
  unfiled: {
    title: 'Everything is in an album',
    body: "Anything you upload here that isn't in an album shows up in this list.",
  },
};

function NothingHere({ view }: { view: LibraryView }) {
  const { title, body } = NOTHING_HERE[view];
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyMedia>
          <MemoriesMark className="h-12 w-auto text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle className="font-display text-xl font-semibold">
          {title}
        </EmptyTitle>
        <EmptyDescription className="text-base">{body}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {view === 'all' ? (
          <UploadButton album={null} />
        ) : (
          <Link
            href={libraryHref('all')}
            className={buttonVariants({ variant: 'link' })}
          >
            See everything
          </Link>
        )}
      </EmptyContent>
    </Empty>
  );
}
