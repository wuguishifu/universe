import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  useCollection,
  useCollectionTimeline,
  useFavorites,
} from '@projects/memories-client';
import type { Collection } from '@projects/memories-contracts';

import { describeLoadError } from '../../../../../../modules/library/album-errors';
import { useHideBottomBar } from '../../../../../../modules/library/bottom-bar';
import { GridHeader } from '../../../../../../modules/library/grid-header';
import { GridMeta } from '../../../../../../modules/library/grid-meta';
import { GridSkeleton } from '../../../../../../modules/library/grid-skeleton';
import { selectButton } from '../../../../../../modules/library/header-items';
import { SelectionToolbar } from '../../../../../../modules/library/selection-toolbar';
import { TimelineGrid } from '../../../../../../modules/library/timeline/timeline-grid';
import { collectionList } from '../../../../../../modules/library/timeline/viewed-list';
import { useDeleteSelected } from '../../../../../../modules/library/use-delete-selected';
import { useFavoriteSelected } from '../../../../../../modules/library/use-favorite-selected';
import { Button, Message } from '../../../../../../modules/ui/ui';

/** All of a collection's items in a grid, like an album's. */
export default function CollectionScreen() {
  const { collectionId } = useLocalSearchParams<{ collectionId: string }>();
  const collection = useCollection(collectionId);

  if (collection.isPending) {
    return (
      <>
        <GridHeader />
        <GridSkeleton header={<GridMeta sample="Album · 24 items" />} />
      </>
    );
  }
  const { data } = collection;
  // A failed refetch keeps the collection it had: these are for a first load that failed, or a 404.
  if (!data) {
    const gone = data === null;
    return (
      <>
        <GridHeader />
        <Message
          title={
            gone ? 'This collection is gone' : "Couldn't load this collection"
          }
          body={
            gone
              ? "It was deleted, or its album isn't shared with you anymore."
              : describeLoadError(collection.error)
          }
          action={
            !gone && (
              <Button
                title="Try again"
                onPress={() => void collection.refetch()}
              />
            )
          }
        />
      </>
    );
  }
  return (
    <CollectionGrid
      key={data.id}
      collection={data}
      onRefresh={collection.refetch}
    />
  );
}

function CollectionGrid({
  collection,
  onRefresh,
}: {
  collection: Collection;
  onRefresh: () => Promise<unknown>;
}) {
  const router = useRouter();
  const { id, album, title, itemCount, startAt, endAt } = collection;
  const source = useCollectionTimeline(collection);
  const favorites = useFavorites();
  const selection = useItemSelection();
  useHideBottomBar(selection.active);
  const { deleting, confirmDelete } = useDeleteSelected(album.id, selection);
  const favoriting = useFavoriteSelected(selection);
  const open = useCallback(
    (itemId: string) =>
      router.push({
        pathname: '/collections/[collectionId]/[itemId]',
        params: { collectionId: id, itemId },
      }),
    [router, id],
  );
  const dates = formatDateRange(startAt, endAt);

  return (
    <>
      <GridHeader
        title={title}
        selection={selection}
        buttons={
          selection.active || itemCount > 0 ? [selectButton(selection)] : []
        }
      />
      <TimelineGrid
        name={collectionList(id)}
        source={source}
        favorites={favorites}
        selection={selection}
        onOpen={open}
        onRefresh={onRefresh}
        header={
          <GridMeta>
            {`${displayTitle(album.title)} · ${formatCount(itemCount, 'item')}${dates ? `\n${dates}` : ''}`}
          </GridMeta>
        }
        empty={
          <Message
            title="Nothing here yet"
            body={`Photos and videos in ${displayTitle(album.title)} that are grouped into this show up here.`}
          />
        }
      />
      {selection.active && (
        <SelectionToolbar
          count={selection.items.length}
          deleting={deleting}
          onDelete={(from) => void confirmDelete(from)}
          favoriting={favoriting}
        />
      )}
    </>
  );
}
