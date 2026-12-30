import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import {
  loadedItems,
  useAlbum,
  useAlbumItem,
  useAlbumItemsInfinite,
} from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { describeLoadError } from '../../../../modules/library/album-errors';
import { ViewerChrome } from '../../../../modules/library/viewer-chrome';
import { ViewerPage } from '../../../../modules/library/viewer-page';
import {
  measureTile,
  setShowingItem,
  takeOpeningRect,
} from '../../../../modules/library/viewer-transition';
import {
  fitInside,
  useZoomTransition,
} from '../../../../modules/library/zoom-transition';
import { VIEWER_BACKGROUND } from '../../../../modules/theme';
import { Button, Message } from '../../../../modules/ui/ui';

/** Loads the album's next page once the viewer is this close to the end of what's loaded. */
const LOAD_MORE_WITHIN = 3;
/** How long opening waits for the item to be on screen before it goes anyway. */
const OPEN_WAIT_MS = 150;

/**
 * An album's items full screen, swiping from one to the next through what the grid loaded (the same
 * query), and loading more near the end. An item that isn't in it (a link from elsewhere) is shown
 * on its own. A tap hides the header and status bar.
 *
 * It opens and closes itself (`useZoomTransition`), over the album: the stack only shows and
 * removes it, at once. It goes as soon as it starts closing, and the album draws the rest.
 */
export default function ViewerScreen() {
  const { slug, itemId } = useLocalSearchParams<{
    slug: string;
    itemId: string;
  }>();
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const album = useAlbum(slug);
  const items = useAlbumItemsInfinite(album.data?.id);
  const [from] = useState(takeOpeningRect);
  const [current, setCurrent] = useState<AlbumItemSummary>();
  const [opened, setOpened] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [closing, setClosing] = useState(false);
  const touchDragged = useRef(false);
  const handedOff = useRef(false);
  // The item showing: the one it was opened on, until another is swiped to.
  const shownId = current?.id ?? itemId;
  // As it's loaded (the page's query): what the album draws once this is gone.
  const detail = useAlbumItem(shownId);

  const transition = useZoomTransition({
    from,
    fitted: fitInside(current?.width, current?.height, width, height),
    flight: {
      thumb: current?.thumb?.url,
      display: detail.data?.display?.url,
    },
    chrome,
    dragEnabled: !zoomed && !closing,
    findTarget: () =>
      current ? measureTile(current.id) : Promise.resolve(undefined),
    onDrag: (dragged) => {
      setDragging(dragged);
      if (dragged) touchDragged.current = true;
      // Let go short, the touch also ends as a tap on the item, just after.
      else setTimeout(() => (touchDragged.current = false), 250);
    },
    onClosing: () => setClosing(true),
    onHandOff: () => {
      handedOff.current = true;
      router.back();
    },
  });

  // Opens once there's something of the item to open: its square stays until then.
  const openedRef = useRef(false);
  const { open } = transition;
  const startOpening = useCallback(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    open();
    setOpened(true);
  }, [open]);
  useEffect(() => {
    const timeout = setTimeout(startOpening, OPEN_WAIT_MS);
    return () => clearTimeout(timeout);
    // Once, from the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The square of the item showing is left empty, so the item seems to come out of it.
  useEffect(() => {
    if (opened && current) setShowingItem(current.id);
  }, [opened, current]);
  // Unless it's closing: the square stays empty until the item lands in it.
  useEffect(
    () => () => {
      if (!handedOff.current) setShowingItem(undefined);
    },
    [],
  );

  // A drag down isn't a tap, even let go of short.
  const toggleChrome = () => {
    if (!touchDragged.current) setChrome((shown) => !shown);
  };

  const list = loadedItems(items.data);
  const index = list.findIndex((item) => item.id === shownId);
  // The items wait for the album: with none (gone, or failed) they never load, so the item is
  // shown on its own instead.
  const listLoading =
    album.isPending || (Boolean(album.data) && items.isPending);

  // The grid had what it opened, but new items can push it past the pages loaded so far. It's shown
  // on its own until they reach it again, or for good if it has left the album: asked for in this
  // one, an item that isn't there comes with another's ID, and every page would be loaded for it.
  const missing = from !== undefined && index < 0 && !listLoading;
  const placed = useAlbumItem(shownId, slug, { enabled: missing });
  const { fetchNextPage } = items;
  const pushedOut =
    missing &&
    !placed.isFetching &&
    placed.data?.albumId === album.data?.id &&
    items.hasNextPage &&
    !items.isFetching &&
    !items.isError;
  useEffect(() => {
    if (pushedOut) void fetchNextPage();
  }, [pushedOut, fetchNextPage]);

  let content;
  if (index >= 0) {
    content = (
      <Pager
        list={list}
        index={index}
        onTap={toggleChrome}
        onCurrent={setCurrent}
        onZoomedChange={setZoomed}
        onShown={startOpening}
        onNearEnd={() => {
          if (items.hasNextPage && !items.isFetchingNextPage) {
            void items.fetchNextPage();
          }
        }}
      />
    );
  } else if (listLoading || detail.isPending) {
    content = <ActivityIndicator color="#ffffff" style={styles.fill} />;
  } else if (detail.data) {
    content = (
      <Single
        item={detail.data}
        onTap={toggleChrome}
        onCurrent={setCurrent}
        onZoomedChange={setZoomed}
        onShown={startOpening}
      />
    );
  } else if (detail.data === null) {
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
        body={describeLoadError(detail.error)}
        action={
          <Button title="Try again" onPress={() => void detail.refetch()} />
        }
      />
    );
  }

  // Dragged or closing, the album shows through: the status bar goes back to its own.
  const leaving = dragging || closing;
  return (
    <GestureHandlerRootView style={styles.fill}>
      <StatusBar
        style={leaving ? 'auto' : 'light'}
        hidden={!chrome && !leaving}
        animated
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.backdrop, transition.backdropStyle]}
      />
      <GestureDetector gesture={transition.gesture}>
        <Animated.View style={[styles.frame, transition.frameStyle]}>
          <Animated.View style={[styles.fill, transition.contentStyle]}>
            {content}
          </Animated.View>
        </Animated.View>
      </GestureDetector>
      <ViewerChrome
        item={current}
        shown={chrome && !leaving}
        onBack={() => void transition.close()}
        style={transition.chromeStyle}
      />
    </GestureHandlerRootView>
  );
}

/** The album's items side by side, at `index`. `onCurrent` gets the one a swipe ends on. */
function Pager({
  list,
  index,
  onTap,
  onCurrent,
  onZoomedChange,
  onShown,
  onNearEnd,
}: {
  list: AlbumItemSummary[];
  index: number;
  onTap: () => void;
  onCurrent: (item: AlbumItemSummary) => void;
  onZoomedChange: (zoomed: boolean) => void;
  onShown: () => void;
  onNearEnd: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const ref = useRef<FlatList<AlbumItemSummary>>(null);
  const [initialIndex] = useState(index);
  /** The index it's scrolled to. */
  const scrolledTo = useRef(index);
  const current = list[index];

  useEffect(() => {
    if (current) onCurrent(current);
  }, [current, onCurrent]);

  // Items added to the album go in front, which moves the current one along. Before it's drawn, so it
  // doesn't change under the user. A swipe is there already.
  useLayoutEffect(() => {
    if (scrolledTo.current === index) return;
    scrolledTo.current = index;
    ref.current?.scrollToIndex({ index, animated: false });
  }, [index]);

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
    <FlatList
      ref={ref}
      data={list}
      keyExtractor={(item) => item.id}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      initialScrollIndex={initialIndex}
      getItemLayout={(_, i) => ({
        length: width,
        offset: width * i,
        index: i,
      })}
      // A page and its neighbours: each fetches its item's media.
      windowSize={3}
      initialNumToRender={1}
      maxToRenderPerBatch={2}
      onMomentumScrollEnd={(event) => {
        const to = Math.round(event.nativeEvent.contentOffset.x / width);
        const item = list[to];
        if (!item) return;
        scrolledTo.current = to;
        onCurrent(item);
      }}
      renderItem={({ item, index: i }) => (
        <ViewerPage
          summary={item}
          width={width}
          height={height}
          active={i === index}
          onTap={onTap}
          onZoomedChange={onZoomedChange}
          onShown={i === index ? onShown : undefined}
        />
      )}
    />
  );
}

function Single({
  item,
  onTap,
  onCurrent,
  onZoomedChange,
  onShown,
}: {
  item: AlbumItemSummary;
  onTap: () => void;
  onCurrent: (item: AlbumItemSummary) => void;
  onZoomedChange: (zoomed: boolean) => void;
  onShown: () => void;
}) {
  const { width, height } = useWindowDimensions();
  useEffect(() => onCurrent(item), [item, onCurrent]);
  return (
    <View style={styles.fill}>
      <ViewerPage
        summary={item}
        width={width}
        height={height}
        active
        onTap={onTap}
        onZoomedChange={onZoomedChange}
        onShown={onShown}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: VIEWER_BACKGROUND,
  },
  // What shows of the screen while it opens and closes: the item, cropped to its square.
  frame: { flex: 1, overflow: 'hidden' },
});
