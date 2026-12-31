import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import {
  formatCount,
  formatDateRange,
  type ItemSelection,
  useAlbum,
  useAlbumTimeline,
  useItemSelection,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { describeLoadError } from '../../../../../modules/library/album-errors';
import { AlbumHeader } from '../../../../../modules/library/album-header';
import { useHideBottomBar } from '../../../../../modules/library/bottom-bar';
import {
  GridSkeleton,
  Pulse,
  TextSkeleton,
} from '../../../../../modules/library/grid-skeleton';
import { SelectionToolbar } from '../../../../../modules/library/selection-toolbar';
import {
  GRID_SIZES,
  TimelineGrid,
} from '../../../../../modules/library/timeline/timeline-grid';
import { albumList } from '../../../../../modules/library/timeline/viewed-list';
import { useDeleteSelected } from '../../../../../modules/library/use-delete-selected';
import { useMoveSelected } from '../../../../../modules/library/use-move-selected';
import { useColors } from '../../../../../modules/theme';
import { Button, Message } from '../../../../../modules/ui/ui';

/** All of an album's items in a grid, by month, to open, or to select and move or delete. */
export default function AlbumScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { width } = useWindowDimensions();
  const album = useAlbum(slug);
  const selection = useItemSelection();
  useHideBottomBar(selection.active);

  // Without the album there's nothing to select.
  const id = album.data?.id ?? '';
  const { deleting, confirmDelete } = useDeleteSelected(id, selection);
  const moveSelected = useMoveSelected({ id, slug }, selection);
  const header = (
    <AlbumHeader
      album={album.data ?? undefined}
      slug={slug}
      selection={selection}
      onDelete={(from) => void confirmDelete(from)}
      onMove={(from) => void moveSelected(from)}
    />
  );

  // Laid out as the album will be, so nothing moves when it arrives.
  if (album.isPending) {
    const columns = GRID_SIZES.columnsFor(width);
    return (
      <>
        {header}
        <GridSkeleton
          header={
            <View style={styles.meta}>
              <Pulse>
                <TextSkeleton sample="Dec 14, 2026 · 24 items" />
              </Pulse>
            </View>
          }
          columns={columns}
          size={(width - GRID_SIZES.gap * (columns - 1)) / columns}
          gap={GRID_SIZES.gap}
        />
      </>
    );
  }
  const { data } = album;
  // A failed refetch keeps the album it had: these are for a first load that failed, or a 404.
  if (!data) {
    const gone = data === null;
    return (
      <>
        {header}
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

  return (
    <>
      {header}
      <AlbumGrid
        key={data.id}
        album={data}
        selection={selection}
        onRefresh={album.refetch}
      />
      {selection.active && (
        <SelectionToolbar
          count={selection.items.length}
          deleting={deleting}
          onDelete={(from) => void confirmDelete(from)}
        />
      )}
    </>
  );
}

function AlbumGrid({
  album,
  selection,
  onRefresh,
}: {
  album: Album;
  selection: ItemSelection;
  onRefresh: () => Promise<unknown>;
}) {
  const colors = useColors();
  const router = useRouter();
  const source = useAlbumTimeline(album.id);
  const { slug } = album;
  const open = useCallback(
    (itemId: string) =>
      router.push({
        pathname: '/albums/[slug]/[itemId]',
        params: { slug, itemId },
      }),
    [router, slug],
  );
  return (
    <TimelineGrid
      name={albumList(slug)}
      source={source}
      selection={selection}
      onOpen={open}
      onRefresh={onRefresh}
      header={
        <View style={styles.meta}>
          <Text style={{ color: colors.muted }}>
            {[
              formatDateRange(album.startAt, album.endAt),
              formatCount(album.itemCount, 'item'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      }
      empty={
        <Message
          title="Nothing here yet"
          body="Photos and videos added to this album show up here once they're ready."
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  meta: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
