import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { VIEWER_BACKGROUND } from '../theme';
import { Button, Message } from '../ui/ui';

import { describeLoadError } from './album-errors';
import { FAVORITES_LIST, useViewedList } from './timeline/viewed-list';
import { ViewerChrome } from './viewer-chrome';
import { OwnItemsContext, useViewerItem } from './viewer-item';
import { ViewerPage } from './viewer-page';
import { ViewerPager } from './viewer-pager';
import {
  measureTile,
  setShowingItem,
  takeOpeningRect,
} from './viewer-transition';
import { fitInside, useZoomTransition } from './zoom-transition';

/** How long opening waits for the item to be on screen before it goes anyway. */
const OPEN_WAIT_MS = 150;

/**
 * A grid's items full screen, swiping from one to the next in the order of the grid under it. Without
 * that grid, or for an item that isn't in it (a link from elsewhere), it's shown on its own. A tap
 * hides the header and status bar.
 *
 * It opens and closes itself (`useZoomTransition`), over the grid: the stack only shows and
 * removes it, at once. It goes as soon as it starts closing, and the rest is drawn over the grid.
 */
export function ItemViewer({
  own = false,
  ...viewer
}: ViewerProps & {
  /** Whether the grid is of the user's own items. */
  own?: boolean;
}) {
  return (
    <OwnItemsContext value={own}>
      <Viewer {...viewer} />
    </OwnItemsContext>
  );
}

type ViewerProps = {
  /** The grid it's over (`viewed-list`). */
  listName: string;
  /** The one it's opened on. */
  itemId: string;
};

function Viewer({ listName, itemId }: ViewerProps) {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const list = useViewedList(listName);
  const [from] = useState(takeOpeningRect);
  const [{ current, position }, setShown] = useState<{
    current?: AlbumItemSummary;
    /** Which of the grid's squares it is, if it's in it. */
    position?: number;
  }>({});
  const setCurrent = useCallback(
    (item: AlbumItemSummary | undefined, at?: number) =>
      setShown({ current: item, position: at }),
    [],
  );
  const [opened, setOpened] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [closing, setClosing] = useState(false);
  const touchDragged = useRef(false);
  const handedOff = useRef(false);
  // The item showing: the one it was opened on, until another is swiped to.
  const shownId = current?.id ?? itemId;
  // As it's loaded (the page's query): what's drawn over the grid once this is gone.
  const detail = useViewerItem(shownId);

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
      current ? measureTile(listName, current.id) : Promise.resolve(undefined),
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
    if (opened && current) {
      setShowingItem({ listName, itemId: current.id, position });
    }
  }, [opened, listName, current, position]);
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

  let single;
  if (detail.isPending) {
    single = <ActivityIndicator color="#ffffff" style={styles.fill} />;
  } else if (detail.data) {
    single = (
      <Single
        item={detail.data}
        onTap={toggleChrome}
        onCurrent={setCurrent}
        onZoomedChange={setZoomed}
        onShown={startOpening}
      />
    );
  } else if (detail.data === null) {
    single = (
      <Message
        onDark
        title="This photo is gone"
        body="It was deleted, or it isn't shared with you anymore."
      />
    );
  } else {
    single = (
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

  // Dragged or closing, the grid shows through: the status bar goes back to its own.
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
            {list ? (
              <ViewerPager
                list={list}
                itemId={itemId}
                onCurrent={setCurrent}
                onTap={toggleChrome}
                onZoomedChange={setZoomed}
                onShown={startOpening}
                fallback={single}
              />
            ) : (
              single
            )}
          </Animated.View>
        </Animated.View>
      </GestureDetector>
      <ViewerChrome
        item={current}
        inFavorites={listName === FAVORITES_LIST}
        shown={chrome && !leaving}
        onBack={() => void transition.close()}
        style={transition.chromeStyle}
      />
    </GestureHandlerRootView>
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
