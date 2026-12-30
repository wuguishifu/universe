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
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';

import { libraryHref, libraryItemHref } from './paths';

/**
 * Everything the user uploaded, newest first, by month; or with `unfiled`, only what's in no album.
 * Opening an item shows it over the grid, as an album's does.
 */
export function LibraryItems({ unfiled }: { unfiled: boolean }) {
  const router = useRouter();
  const source = useLibraryTimeline({ unfiled });
  const { data } = useQuery(timelineMonths(source));
  const total = data?.months.reduce((sum, { count }) => sum + count, 0);
  const selection = useItemSelection();

  return (
    <>
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="flex-1 basis-32 font-display text-3xl font-semibold tracking-tight">
            Library
          </h1>
          <div className="flex shrink-0 flex-wrap gap-2">
            {!!total && <SelectButton selection={selection} />}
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
              <TabsTrigger value="unfiled">Not in an album</TabsTrigger>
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
        key={unfiled ? 'unfiled' : 'all'}
        source={source}
        selection={selection}
        hrefFor={(item) => libraryItemHref(item.id, { unfiled })}
        empty={<NothingHere unfiled={unfiled} />}
      />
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
          {unfiled ? 'Everything is in an album' : 'Nothing here yet!'}
        </EmptyTitle>
        <EmptyDescription className="text-base">
          {unfiled
            ? "Anything you upload here that isn't in an album shows up in this list."
            : 'Upload photos and videos here, then add them to albums whenever you like. Only you can see your library.'}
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
