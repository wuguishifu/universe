import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import {
  formatCount,
  formatDateRange,
  useAlbum,
  useAlbumTimeline,
  useItemSelection,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';
import {
  useAlbumCollections,
  useEntriesTimeline,
  useFavorites,
} from '@projects/memories-client';

import { describeLoadError } from '../../../../../../modules/library/album-errors';
import { AlbumHeader } from '../../../../../../modules/library/album-header';
import { useHideBottomBar } from '../../../../../../modules/library/bottom-bar';
import { CollectionTile } from '../../../../../../modules/library/collection-tile';
import { GridHeader } from '../../../../../../modules/library/grid-header';
import { GridMeta } from '../../../../../../modules/library/grid-meta';
import { GridSkeleton } from '../../../../../../modules/library/grid-skeleton';
import { SelectionToolbar } from '../../../../../../modules/library/selection-toolbar';
import { TimelineGrid } from '../../../../../../modules/library/timeline/timeline-grid';
import { albumList } from '../../../../../../modules/library/timeline/viewed-list';
import { useDeleteSelected } from '../../../../../../modules/library/use-delete-selected';
import { useFavoriteSelected } from '../../../../../../modules/library/use-favorite-selected';
import { useMoveSelected } from '../../../../../../modules/library/use-move-selected';
import { Button, Message } from '../../../../../../modules/ui/ui';

/**
 * All of an album in a grid, by month, to open, or to select and move or delete. Each collection is one
 * square, where its latest item goes, or every item is there by itself.
 */
export default function AlbumScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const album = useAlbum(slug);

  // Laid out as the album will be, so nothing moves when it arrives.
  if (album.isPending) {
    return (
      <>
        <GridHeader />
        <GridSkeleton header={<GridMeta sample="Dec 14, 2026 · 24 items" />} />
      </>
    );
  }
  const { data } = album;
  // A failed refetch keeps the album it had: these are for a first load that failed, or a 404.
  if (!data) {
    const gone = data === null;
    return (
      <>
        <GridHeader />
        <Message
          title={gone ? 'This album is gone' : "Couldn't load this album"}
          body={
            gone
              ? "It was deleted, or it isn't shared with you anymore."
              : describeLoadError(album.error)
          }
          action={
            !gone && (
              <Button title="Try again" onPress={() => void album.refetch()} />
            )
          }
        />
      </>
    );
  }
  return <AlbumGrid key={data.id} album={data} onRefresh={album.refetch} />;
}

function AlbumGrid({
  album,
  onRefresh,
}: {
  album: Album;
  onRefresh: () => Promise<unknown>;
}) {
  const router = useRouter();
  const { id, slug } = album;
  const [grouped, setGrouped] = useState(true);
  const entries = useEntriesTimeline(id);
  const everything = useAlbumTimeline(id);
  const collections = useAlbumCollections(id);
  const favorites = useFavorites();
  const selection = useItemSelection();
  useHideBottomBar(selection.active);

  const { deleting, confirmDelete } = useDeleteSelected(id, selection);
  const favoriting = useFavoriteSelected(selection);
  const moveSelected = useMoveSelected({ id, slug }, selection);
  const open = useCallback(
    (itemId: string) =>
      router.push({
        pathname: '/albums/[slug]/[itemId]',
        params: { slug, itemId },
      }),
    [router, slug],
  );

  return (
    <>
      <AlbumHeader
        album={album}
        hasCollections={!!collections.data?.length}
        grouped={grouped}
        onGroupedChange={setGrouped}
        selection={selection}
        onDelete={(from) => void confirmDelete(from)}
        onMove={(from) => void moveSelected(from)}
      />
      <TimelineGrid
        key={grouped ? 'grouped' : 'everything'}
        name={albumList(slug)}
        source={grouped ? entries : everything}
        renderOther={(collection, { size, waiting, selecting }) => (
          <CollectionTile
            collection={collection}
            size={size}
            waiting={waiting}
            disabled={selecting}
          />
        )}
        favorites={favorites}
        selection={selection}
        onOpen={open}
        onRefresh={() => Promise.all([onRefresh(), collections.refetch()])}
        header={
          <GridMeta>
            {[
              formatDateRange(album.startAt, album.endAt),
              formatCount(album.itemCount, 'item'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </GridMeta>
        }
        empty={
          <Message
            title="Nothing here yet"
            body="Photos and videos added to this album show up here once they're ready."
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
