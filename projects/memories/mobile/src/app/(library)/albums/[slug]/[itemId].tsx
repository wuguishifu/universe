import {
  type NativeStackNavigationProp,
  Stack,
  useLocalSearchParams,
  useNavigation,
  usePreventZoomTransitionDismissal,
} from 'expo-router';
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

import { ViewerChrome } from '../../../../../modules/viewer-chrome';
import { describeLoadError } from '../../../../modules/library/album-errors';
import { LiveBadge } from '../../../../modules/library/live-badge';
import { SaveButton } from '../../../../modules/library/save-button';
import {
  ViewerPage,
  ZoomTarget,
} from '../../../../modules/library/viewer-page';
import { Button, Message } from '../../../../modules/ui/ui';

/** Loads the album's next page once the viewer is this close to the end of what's loaded. */
const LOAD_MORE_WITHIN = 3;

/**
 * An album's items full screen, swiping from one to the next through what the grid loaded (the same
 * query), and loading more near the end. An item that isn't in it (a link from elsewhere) is shown
 * on its own. A tap fades the header and status bar out. Opened from a grid square on iOS 18+, it
 * zooms out of it, and a drag down shrinks it back into that square.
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
  const [zoomed, setZoomed] = useState(false);
  const closing = useClosing();
  // A drag down let go of short ends as a touch on the item, which isn't a tap.
  const toggleChrome = () => {
    if (!closing) setChrome((shown) => !shown);
  };
  // Closing, the screen below needs its bar and status bar back, whatever this one had.
  const chromeShown = chrome || closing;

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
        onZoomedChange={setZoomed}
        chrome={chromeShown}
      />
    );
  } else if (listLoading || single.isPending) {
    content = <ActivityIndicator color="#ffffff" style={styles.fill} />;
  } else if (single.data) {
    content = (
      <Single
        item={single.data}
        onTap={toggleChrome}
        onZoomedChange={setZoomed}
        chrome={chromeShown}
      />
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
    // The black behind it is `ViewerChrome`'s, done natively, so closing it leaves only the item.
    <View style={styles.fill}>
      <StatusBar style="light" hidden={!chromeShown} animated />
      <ViewerChrome barVisible={chromeShown} backdropVisible={!closing} />
      <DismissalGuard zoomed={zoomed} />
      {content}
    </View>
  );
}

function Pager({
  list,
  startIndex,
  onTap,
  onNearEnd,
  onZoomedChange,
  chrome,
}: {
  list: AlbumItemSummary[];
  startIndex: number;
  onTap: () => void;
  onNearEnd: () => void;
  onZoomedChange: (zoomed: boolean) => void;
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
      <ZoomTarget item={current} width={width} height={height} />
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
            onZoomedChange={onZoomedChange}
          />
        )}
      />
    </>
  );
}

function Single({
  item,
  onTap,
  onZoomedChange,
  chrome,
}: {
  item: AlbumItemSummary;
  onTap: () => void;
  onZoomedChange: (zoomed: boolean) => void;
  chrome: boolean;
}) {
  const { width, height } = useWindowDimensions();
  return (
    <>
      <Title item={item} chrome={chrome} />
      <ZoomTarget item={item} width={width} height={height} />
      <ViewerPage
        summary={item}
        width={width}
        height={height}
        active
        onTap={onTap}
        onZoomedChange={onZoomedChange}
      />
    </>
  );
}

/**
 * Whether the screen is closing: from the start of a drag down (or any other way back) until the
 * drag, let go of short, has put the screen back.
 */
function useClosing() {
  const navigation =
    useNavigation<NativeStackNavigationProp<Record<string, object>>>();
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const offStart = navigation.addListener('transitionStart', (event) =>
      setClosing(event.data.closing),
    );
    // A drag let go of short doesn't start the screen appearing again: it's cancelled.
    const offCancel = navigation.addListener('gestureCancel', () =>
      setClosing(false),
    );
    return () => {
      offStart();
      offCancel();
    };
  }, [navigation]);
  return closing;
}

/**
 * Pinched in, a drag pans the photo: only unzoomed does it dismiss. Its own component because the
 * hook re-renders whatever calls it on every change to the screen's options, and the screen sets
 * options as it renders: called from the screen, the two loop.
 */
function DismissalGuard({ zoomed }: { zoomed: boolean }) {
  usePreventZoomTransitionDismissal({
    unstable_dismissalBoundsRect: zoomed ? { maxX: 0, maxY: 0 } : undefined,
  });
  return null;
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
        title: item ? formatTakenAt(item.takenAt) : '',
        // Beside the back button, not in place of it.
        headerBackVisible: true,
        headerLeft: item?.isLivePhoto ? () => <LiveBadge label /> : undefined,
        // Faded out with the bar, but the header still hit-tests its buttons on their own.
        headerRight: item
          ? () => (
              <View
                collapsable={false}
                pointerEvents={chrome ? 'auto' : 'none'}
              >
                <SaveButton itemId={item.id} />
              </View>
            )
          : undefined,
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
