'use client';

import Link from 'next/link';
import { useState } from 'react';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  isNotFound,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  albumHref,
  ItemGrid,
  PagedList,
  PageHeader,
  SelectButton,
  UploadButton,
  useWatchAlbum,
} from '@libs/photos-library-web';
import {
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Spinner,
} from '@libs/web-ui';
import { useCollection, useCollectionItems } from '@projects/memories-client';
import type { Collection } from '@projects/memories-contracts';

import { ALBUMS_PATH } from '../albums/paths';
import { MemoriesMark } from '../brand/mark';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';

import { DeleteCollectionButton } from './delete-collection-button';
import { GroupItemsButton } from './group-items-button';
import { RenameCollectionButton } from './name-collection-button';
import { collectionHref, collectionItemHref, COLLECTIONS_PATH } from './paths';
import { UngroupItemsButton } from './ungroup-items-button';

/** A page of a collection's items, like an album's. */
export function CollectionPage({
  collectionId,
  page,
}: {
  collectionId: string;
  page: number;
}) {
  const { data: collection, error } = useCollection(collectionId);
  useWatchAlbum(collection?.album.id);
  const [leaving, setLeaving] = useState(false);

  // collections/error.tsx offers to try again.
  if (error) throw error;
  if (collection === undefined || (collection === null && leaving)) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (collection === null) {
    return (
      <Empty className="py-24">
        <EmptyHeader>
          <EmptyMedia>
            <MemoriesMark className="h-12 w-auto text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle className="font-display text-xl font-semibold">
            There&apos;s no collection here
          </EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Link
            href={COLLECTIONS_PATH}
            className={buttonVariants({ variant: 'link' })}
          >
            All collections
          </Link>
        </EmptyContent>
      </Empty>
    );
  }
  return (
    <CollectionItems
      collection={collection}
      page={page}
      setLeaving={setLeaving}
    />
  );
}

function CollectionItems({
  collection,
  page,
  setLeaving,
}: {
  collection: Collection;
  page: number;
  setLeaving: (leaving: boolean) => void;
}) {
  const { id, album, title, itemCount } = collection;
  const { data, error, isPlaceholderData } = useCollectionItems(
    album.id,
    id,
    page,
  );
  const selection = useItemSelection();
  // They're gone when it is, which its own query is about to say.
  if (error && !isNotFound(error)) throw error;
  const pageItems = data?.items ?? [];

  return (
    <>
      <PageHeader
        back={{
          href: albumHref(ALBUMS_PATH, album.slug),
          label: displayTitle(album.title),
        }}
        title={title}
        details={
          itemCount > 0 && [
            formatDateRange(collection.startAt, collection.endAt),
            formatCount(itemCount, 'item'),
          ]
        }
      >
        {itemCount > 0 && <SelectButton selection={selection} />}
        <RenameCollectionButton collection={collection} />
        <DeleteCollectionButton
          collection={collection}
          setLeaving={setLeaving}
        />
        <UploadButton album={{ id: album.id, title, part: id }} />
      </PageHeader>
      <PagedList
        list={data}
        page={page}
        pageItems={pageItems}
        selection={selection}
        selectionActions={({ items, onRemoved }) => (
          <>
            <GroupItemsButton
              album={album}
              items={items}
              except={id}
              onGrouped={({ count }) => onRemoved(count)}
            />
            <UngroupItemsButton
              collection={collection}
              items={items}
              onRemoved={onRemoved}
            />
            <AddItemsButton
              album={album}
              items={items}
              // Adding leaves them here.
              onAdded={() => onRemoved(0)}
            />
            <DeleteItemsButton
              album={album}
              items={items}
              onRemoved={onRemoved}
            />
          </>
        )}
        hrefFor={(n) => collectionHref(id, n)}
        empty={{
          title: 'Nothing here yet!',
          description: `Upload photos and videos here, or select some in ${displayTitle(album.title)} and group them into it.`,
        }}
      >
        <ItemGrid
          items={pageItems}
          selection={selection}
          hrefFor={(item) => collectionItemHref(id, item.id)}
          stale={isPlaceholderData}
        />
      </PagedList>
    </>
  );
}
