import { Stack, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated from 'react-native-reanimated';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  useAlbum,
  useAlbumItemsInfinite,
  useItemSelection,
} from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { describeLoadError } from '../../../../modules/library/album-errors';
import {
  GridSkeleton,
  Pulse,
  TextSkeleton,
  TileSkeletons,
} from '../../../../modules/library/grid-skeleton';
import { ItemTile } from '../../../../modules/library/item-tile';
import {
  CancelSelectionButton,
  SelectButton,
} from '../../../../modules/library/select-button';
import { SelectionToolbar } from '../../../../modules/library/selection-toolbar';
import { ShareButton } from '../../../../modules/library/share-button';
import { usePullToRefresh } from '../../../../modules/library/use-pull-to-refresh';
import { useFollowViewer } from '../../../../modules/library/viewer-transition';
import {
  useAlbumScroll,
  useFinishLanding,
} from '../../../../modules/library/zoom-transition';
import { useColors } from '../../../../modules/theme';
import { Button, Message } from '../../../../modules/ui/ui';
import { UploadButton } from '../../../../modules/upload/upload-button';
import {
  useHideUploadTray,
  useUploadTrayInset,
} from '../../../../modules/upload/upload-tray';

/** Tiles per row, by the screen's width: 3 upright, more on its side. */
const TILE_TARGET = 130;
const GAP = 2;

/** An album's items in a grid, loading more as it scrolls, to open or to select and delete. */
export default function AlbumScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const album = useAlbum(slug);
  const items = useAlbumItemsInfinite(album.data?.id);
  const pull = usePullToRefresh(() =>
    Promise.all([album.refetch(), items.refetch()]),
  );
  const trayInset = useUploadTrayInset();
  const listRef = useRef<FlatList<AlbumItemSummary>>(null);
  const finishLanding = useFinishLanding();
  const onScroll = useAlbumScroll();
  const selection = useItemSelection();
  useHideUploadTray(selection.active);

  const columns = Math.max(3, Math.round(width / TILE_TARGET));
  const size = (width - GAP * (columns - 1)) / columns;
  const title = album.data ? displayTitle(album.data.title) : '';
  const list = items.data?.pages.flatMap((page) => page.items) ?? [];
  useFollowViewer(
    listRef,
    list.map((item) => item.id),
    columns,
  );

  const loaded = album.data;
  const selectedCount = selection.items.length;
  const screen = selection.active ? (
    <Stack.Screen
      options={{
        headerTransparent: true,
        title:
          selectedCount === 0
            ? 'Select items'
            : `${selectedCount.toLocaleString()} selected`,
        // Leaving the album would lose what's selected: Cancel first.
        headerBackVisible: false,
        gestureEnabled: false,
        headerRight: () => <CancelSelectionButton selection={selection} />,
      }}
    />
  ) : (
    <Stack.Screen
      options={{
        headerTransparent: true,
        title,
        headerBackVisible: true,
        headerBackButtonDisplayMode: 'minimal',
        gestureEnabled: true,
        headerRight: loaded
          ? () => (
              <View style={styles.actions}>
                {loaded.itemCount > 0 && <SelectButton selection={selection} />}
                <ShareButton slug={slug} />
                <UploadButton album={loaded} />
              </View>
            )
          : undefined,
      }}
    />
  );

  // Laid out as the album will be, so nothing moves when it arrives.
  if (album.isPending) {
    return (
      <>
        {screen}
        <GridSkeleton
          header={
            <View style={styles.meta}>
              <Pulse>
                <TextSkeleton sample="Dec 14, 2026 · 24 items" />
              </Pulse>
            </View>
          }
          columns={columns}
          size={size}
          gap={GAP}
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
        {screen}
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

  const dates = formatDateRange(data.startAt, data.endAt);

  return (
    <>
      {screen}
      <Animated.FlatList
        ref={listRef}
        onScroll={onScroll}
        key={columns}
        data={list}
        keyExtractor={(item) => item.id}
        numColumns={columns}
        contentInsetAdjustmentBehavior="automatic"
        columnWrapperStyle={styles.row}
        contentContainerStyle={[styles.content, { paddingBottom: trayInset }]}
        refreshControl={<RefreshControl {...pull} />}
        renderItem={({ item }) => (
          <ItemTile item={item} slug={slug} size={size} selection={selection} />
        )}
        // Following the viewer to a row that isn't laid out yet: about where it would be.
        // A viewer's item still shrinking into its square when the grid moves lands at once.
        onScrollBeginDrag={finishLanding}
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({
            offset: info.averageItemLength * info.index,
            animated: false,
          });
        }}
        onEndReachedThreshold={1.5}
        onEndReached={() => {
          if (items.hasNextPage && !items.isFetchingNextPage) {
            void items.fetchNextPage();
          }
        }}
        ListHeaderComponent={
          <View style={styles.meta}>
            <Text style={{ color: colors.muted }}>
              {[dates, formatCount(data.itemCount, 'item')]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        }
        ListEmptyComponent={
          // With more to load, deleting all that was here only empties it until that's fetched.
          items.isPending || items.hasNextPage ? (
            <TileSkeletons columns={columns} size={size} gap={GAP} />
          ) : items.isError ? (
            <Message
              title="Couldn't load the photos"
              body={describeLoadError(items.error)}
              action={
                <Button
                  title="Try again"
                  onPress={() => void items.refetch()}
                />
              }
            />
          ) : (
            <Message
              title="Nothing here yet"
              body="Photos and videos added to this album show up here once they're ready."
            />
          )
        }
        ListFooterComponent={
          items.isFetchingNextPage ? (
            <View style={styles.footer}>
              <ActivityIndicator />
            </View>
          ) : null
        }
      />
      {selection.active && (
        <SelectionToolbar albumId={data.id} selection={selection} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: GAP, flexGrow: 1 },
  row: { gap: GAP },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 8,
  },
  meta: {
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 12,
    width: '100%',
    textAlign: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: { padding: 24 },
});
