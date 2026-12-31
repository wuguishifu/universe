'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import {
  formatCount,
  timelineMonths,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  SelectButton,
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
  Tabs,
  TabsList,
  TabsTrigger,
} from '@libs/web-ui';
import { useLibraryTimeline } from '@projects/memories-client';

import { MemoriesMark } from '../brand/mark';
import { FavoriteItemsButton } from '../favorites/favorite-items-button';
import { useFavoriteMark } from '../favorites/use-favorite-mark';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';

import {
  filterOf,
  libraryHref,
  libraryItemHref,
  type LibraryView,
} from './paths';

const TABS: { view: LibraryView; label: string }[] = [
  { view: 'all', label: 'Everything' },
  { view: 'favorites', label: 'Favorites' },
  { view: 'unfiled', label: 'Not in an album' },
];

/**
 * Everything the user uploaded, newest first, by month; or only their favorites, or what's in no album.
 * Opening an item shows it over the grid, as an album's does.
 */
export function LibraryItems({ view }: { view: LibraryView }) {
  const router = useRouter();
  const source = useLibraryTimeline(filterOf(view));
  const { data } = useQuery(timelineMonths(source));
  const total = data?.months.reduce((sum, { count }) => sum + count, 0);
  const selection = useItemSelection();
  const renderMark = useFavoriteMark();

  return (
    <>
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="flex-1 basis-32 font-display text-3xl font-semibold tracking-tight">
            Library
          </h1>
          <div className="flex shrink-0 flex-wrap gap-2">
            {!!total && <SelectButton selection={selection} />}
            {/* What's uploaded wouldn't show up among the favorites. */}
            {view !== 'favorites' && <UploadButton album={null} />}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Tabs
            value={view}
            onValueChange={(value) => {
              const next = TABS.find((tab) => tab.view === value);
              if (!next) return;
              // What's selected may not be in the other list.
              selection.end();
              router.push(libraryHref(next.view));
            }}
          >
            <TabsList>
              {TABS.map((tab) => (
                <TabsTrigger key={tab.view} value={tab.view}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {!!total && (
            <p className="text-muted-foreground">
              {formatCount(total, 'item')}
            </p>
          )}
        </div>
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
      {view !== 'all' && (
        <EmptyContent>
          <Link
            href={libraryHref('all')}
            className={buttonVariants({ variant: 'link' })}
          >
            See everything
          </Link>
        </EmptyContent>
      )}
    </Empty>
  );
}
