'use client';

import Link from 'next/link';
import { useState } from 'react';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  albumHref,
  EmptyList,
  PageHeader,
  SelectButton,
  SelectionBar,
  Timeline,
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
import {
  useCollection,
  useCollectionTimeline,
} from '@projects/memories-client';
import type { Collection } from '@projects/memories-contracts';

import { ALBUMS_PATH } from '../albums/paths';
import { MemoriesMark } from '../brand/mark';
import { FavoriteItemsButton } from '../favorites/favorite-items-button';
import { useFavoriteMark } from '../favorites/use-favorite-mark';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';

import { DeleteCollectionButton } from './delete-collection-button';
import { GroupItemsButton } from './group-items-button';
import { RenameCollectionButton } from './name-collection-button';
import { collectionItemHref, COLLECTIONS_PATH } from './paths';
import { UngroupItemsButton } from './ungroup-items-button';

/** All of a collection's items, like an album's. */
export function CollectionPage({ collectionId }: { collectionId: string }) {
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
  return <CollectionItems collection={collection} setLeaving={setLeaving} />;
}

function CollectionItems({
  collection,
  setLeaving,
}: {
  collection: Collection;
  setLeaving: (leaving: boolean) => void;
}) {
  const { id, album, title, itemCount } = collection;
  const source = useCollectionTimeline(collection);
  const selection = useItemSelection();
  const { items, end } = selection;
  const renderMark = useFavoriteMark();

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
      {selection.active && (
        <SelectionBar selection={selection}>
          <FavoriteItemsButton items={items} onDone={end} />
          <GroupItemsButton
            album={album}
            items={items}
            except={id}
            onGrouped={end}
          />
          <UngroupItemsButton
            collection={collection}
            items={items}
            onRemoved={end}
          />
          <AddItemsButton album={album} items={items} onAdded={end} />
          <DeleteItemsButton album={album} items={items} onRemoved={end} />
        </SelectionBar>
      )}
      <Timeline
        key={id}
        source={source}
        selection={selection}
        hrefFor={(item) => collectionItemHref(id, item.id)}
        renderMark={renderMark}
        empty={
          <EmptyList
            description={`Upload photos and videos here, or select some in ${displayTitle(album.title)} and group them into it.`}
          />
        }
      />
    </>
  );
}
