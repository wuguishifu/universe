import { Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import {
  formatTakenAt,
  useAlbum,
  useAlbumItem,
  useAlbumItemsInfinite,
} from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { describeLoadError } from '../../../../modules/library/album-errors';
import { LiveBadge } from '../../../../modules/library/live-badge';
import { SaveButton } from '../../../../modules/library/save-button';
import { ViewerPage } from '../../../../modules/library/viewer-page';
import { VIEWER_BACKGROUND } from '../../../../modules/theme';
import { Button, Message } from '../../../../modules/ui/ui';

/** Loads the album's next page once the viewer is this close to the end of what's loaded. */
const LOAD_MORE_WITHIN = 3;

/**
 * An album's items full screen, swiping from one to the next through what the grid loaded (the same
 * query), and loading more near the end. An item that isn't in it (a link from elsewhere) is shown
 * on its own. A tap hides the header and status bar.
 */
export default function ViewerScreen() {
  const { slug, itemId } = useLocalSearchParams<{
    slug: string;
    itemId: string;
  }>();
  const album = useAlbum(slug);
  const items = useAlbumItemsInfinite(album.data?.id);
  const single = useAlbumItem(itemId);
  const [chrome, setChrome] = useState(true);
  const toggleChrome = () => setChrome((shown) => !shown);

  const list = items.data?.pages.flatMap((page) => page.items) ?? [];
  const startIndex = list.findIndex((item) => item.id === itemId);
  // The items wait for the album: with none (gone, or failed) they never load, so the item is
  // shown on its own instead.
  const listLoading =
    album.isPending || (Boolean(album.data) && items.isPending);

  let content;
  if (startIndex >= 0) {
    content = (
      <Pager
        list={list}
        startIndex={startIndex}
        onTap={toggleChrome}
        onNearEnd={() => {
          if (items.hasNextPage && !items.isFetchingNextPage) {
            void items.fetchNextPage();
          }
        }}
        chrome={chrome}
      />
    );
  } else if (listLoading || single.isPending) {
    content = <ActivityIndicator color="#ffffff" style={styles.fill} />;
  } else if (single.data) {
    content = (
      <Single item={single.data} onTap={toggleChrome} chrome={chrome} />
    );
  } else if (single.data === null) {
    content = (
      <Message
        onDark
        title="This photo is gone"
        body="It was deleted, or it isn't shared with you anymore."
      />
    );
  } else {
    content = (
      <Message
        onDark
        title="Couldn't load this photo"
        body={describeLoadError(single.error)}
        action={
          <Button title="Try again" onPress={() => void single.refetch()} />
        }
      />
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: VIEWER_BACKGROUND }]}>
      <StatusBar style="light" hidden={!chrome} />
      <Stack.Screen options={{ headerShown: chrome }} />
      {content}
    </View>
  );
}

function Pager({
  list,
  startIndex,
  onTap,
  onNearEnd,
  chrome,
}: {
  list: AlbumItemSummary[];
  startIndex: number;
  onTap: () => void;
  onNearEnd: () => void;
  chrome: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(startIndex);
  const ref = useRef<FlatList<AlbumItemSummary>>(null);
  const current = list[index];

  // A turned phone changes the page width: stay on the same item.
  useEffect(() => {
    ref.current?.scrollToIndex({ index, animated: false });
    // Only on a new width; `index` is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  useEffect(() => {
    if (index >= list.length - LOAD_MORE_WITHIN) onNearEnd();
  }, [index, list.length, onNearEnd]);

  return (
    <>
      <Title item={current} chrome={chrome} />
      <FlatList
        ref={ref}
        data={list}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={startIndex}
        getItemLayout={(_, i) => ({
          length: width,
          offset: width * i,
          index: i,
        })}
        // A page and its neighbours: each fetches its item's media.
        windowSize={3}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        onMomentumScrollEnd={(event) =>
          setIndex(Math.round(event.nativeEvent.contentOffset.x / width))
        }
        renderItem={({ item, index: i }) => (
          <ViewerPage
            summary={item}
            width={width}
            height={height}
            active={i === index}
            onTap={onTap}
          />
        )}
      />
    </>
  );
}

function Single({
  item,
  onTap,
  chrome,
}: {
  item: AlbumItemSummary;
  onTap: () => void;
  chrome: boolean;
}) {
  const { width, height } = useWindowDimensions();
  return (
    <>
      <Title item={item} chrome={chrome} />
      <ViewerPage
        summary={item}
        width={width}
        height={height}
        active
        onTap={onTap}
      />
    </>
  );
}

/** When it was taken, in the header, whether it's a Live Photo, and saving it to Photos. */
function Title({
  item,
  chrome,
}: {
  item: AlbumItemSummary | undefined;
  chrome: boolean;
}) {
  return (
    <Stack.Screen
      options={{
        title: item && chrome ? formatTakenAt(item.takenAt) : '',
        // Beside the back button, not in place of it.
        headerBackVisible: true,
        headerLeft: item?.isLivePhoto ? () => <LiveBadge label /> : undefined,
        headerRight: item ? () => <SaveButton itemId={item.id} /> : undefined,
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
