import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { type FlatList, useWindowDimensions, type View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  type AnimatedRef,
  measure,
  scrollTo,
  useAnimatedRef,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import type { ItemSelection } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

/** How far sideways a finger goes to start selecting, or up or down to scroll instead. */
const DECIDE_DISTANCE = 10;
/** How long a finger stays down to start selecting, in milliseconds. */
const HOLD_DURATION = 500;
/** The system's bars, inside the safe area: the grid goes under them. */
const HEADER_HEIGHT = 54;
const TOOLBAR_HEIGHT = 52;
/** How close to a bar the finger scrolls the grid, and how fast (points a second) right at it. */
const SCROLL_ZONE = 90;
const SCROLL_SPEED = 900;

/**
 * Selecting by dragging across the grid, as Photos does. While `selection` is active, a drag that
 * starts sideways selects from the square it started on to the one under the finger, wherever it goes
 * from there, and scrolls the grid near its top and bottom. One that starts up or down scrolls, as
 * ever.
 *
 * Until then, holding a square down starts selecting with it, and the same finger can drag on from
 * there in any direction. That's a gesture here rather than a long press on the square because going
 * back is only turned off for touches that start after selecting does: this one has to take the touch
 * for itself, or swiping right with it leaves the album.
 *
 * The list gets `gesture`, and what's above the squares in it gets `headerRef`. The list has to fill
 * the screen, and have `scrollToOverflowEnabled` while it's selecting.
 */
export function useDragSelect<T extends AlbumItemSummary>({
  selection,
  list,
  columns,
  size,
  gap,
  listRef,
}: {
  selection: ItemSelection;
  list: T[];
  columns: number;
  size: number;
  gap: number;
  listRef: AnimatedRef<FlatList<T>>;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const top = insets.top + HEADER_HEIGHT;
  const bottom = height - insets.bottom - TOOLBAR_HEIGHT;

  const headerRef = useAnimatedRef<View>();
  // Both as a drag starts, and only `scroll` changes during it. They're measured rather than kept
  // from scroll events: there are none for where a list that hasn't been scrolled starts.
  const headerHeight = useSharedValue(0);
  const scroll = useSharedValue(0);
  const fingerX = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const downX = useSharedValue(0);
  const downY = useSharedValue(0);
  /** Whether the finger has gone anywhere: one held still near an edge doesn't scroll. */
  const moved = useSharedValue(false);
  /** The square last dragged to, or -1 when nothing's being dragged. */
  const at = useSharedValue(-1);

  const count = list.length;
  /** The index of the square at a point on screen. Past the last one, or above the first: not one. */
  const indexAt = (x: number, y: number) => {
    'worklet';
    const pitch = size + gap;
    const row = Math.floor(
      (y + scroll.value - headerHeight.value - gap) / pitch,
    );
    const column = Math.min(columns - 1, Math.max(0, Math.floor(x / pitch)));
    return row * columns + column;
  };

  // The drag outlives the render it started in: more of the album loads as it scrolls.
  const latest = useRef({ list, selection });
  useEffect(() => {
    latest.current = { list, selection };
  });
  const onStart = (index: number) => {
    const item = latest.current.list[index];
    if (!item) return;
    latest.current.selection.startDrag(item);
    autoScroll.setActive(true);
  };
  // The touch that started selecting, which `hold` is kept on for until it's over.
  const [holding, setHolding] = useState(false);
  const onHold = (index: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setHolding(true);
    onStart(index);
  };
  const onMove = (index: number) => {
    const { list: items, selection: current } = latest.current;
    const item = items[index];
    if (item) current.dragTo(item, items);
  };
  const onEnd = () => {
    autoScroll.setActive(false);
    setHolding(false);
    latest.current.selection.endDrag();
  };

  const follow = () => {
    'worklet';
    // Past either end of the grid, it's at that end.
    const index = Math.min(
      count - 1,
      Math.max(0, indexAt(fingerX.value, fingerY.value)),
    );
    if (index === at.value) return;
    at.value = index;
    scheduleOnRN(onMove, index);
  };

  const autoScroll = useFrameCallback(({ timeSincePreviousFrame }) => {
    if (at.value < 0 || !moved.value) return;
    const above = top + SCROLL_ZONE - fingerY.value;
    const below = fingerY.value - (bottom - SCROLL_ZONE);
    const into = above > 0 ? -above : below > 0 ? below : 0;
    if (into === 0) return;
    const speed = Math.max(-1, Math.min(1, into / SCROLL_ZONE)) * SCROLL_SPEED;
    const distance = (speed * (timeSincePreviousFrame ?? 16)) / 1000;
    // To the last row above the toolbar, or the first under the header. Never back the other way,
    // if it's somehow past that already.
    const rows = Math.ceil(count / columns);
    const last = headerHeight.value + rows * (size + gap) - bottom;
    const next =
      distance > 0
        ? Math.max(scroll.value, Math.min(last, scroll.value + distance))
        : Math.min(scroll.value, Math.max(-top, scroll.value + distance));
    if (next === scroll.value) return;
    scrollTo(listRef, 0, next, false);
    scroll.value = next;
    follow();
  }, false);

  const move = (event: { absoluteX: number; absoluteY: number }) => {
    'worklet';
    if (at.value < 0) return;
    fingerX.value = event.absoluteX;
    fingerY.value = event.absoluteY;
    moved.value ||=
      Math.hypot(fingerX.value - downX.value, fingerY.value - downY.value) >=
      DECIDE_DISTANCE;
    if (moved.value) follow();
  };
  /** Starts a drag from the square the finger went down on, if it was on one. */
  const begin = (
    event: { absoluteX: number; absoluteY: number },
    started: (index: number) => void,
  ) => {
    'worklet';
    const header = measure(headerRef);
    if (!header) return;
    headerHeight.value = header.height;
    scroll.value = -header.pageY;
    const index = indexAt(downX.value, downY.value);
    if (index < 0 || index >= count) return;
    at.value = index;
    scheduleOnRN(started, index);
    move(event);
  };
  const finish = () => {
    'worklet';
    if (at.value < 0) return;
    at.value = -1;
    scheduleOnRN(onEnd);
  };
  // Kept as the finger goes down: a pan's own translation starts from where it was recognized.
  const down = (event: { absoluteX: number; absoluteY: number }) => {
    'worklet';
    downX.value = event.absoluteX;
    downY.value = event.absoluteY;
    moved.value = false;
  };

  const swipe = Gesture.Pan()
    .enabled(selection.active && !holding)
    .maxPointers(1)
    .activeOffsetX([-DECIDE_DISTANCE, DECIDE_DISTANCE])
    .failOffsetY([-DECIDE_DISTANCE, DECIDE_DISTANCE])
    .onBegin(down)
    .onStart((event) => begin(event, onStart))
    .onUpdate(move)
    .onFinalize(finish);
  const hold = Gesture.Pan()
    .enabled(count > 0 && (!selection.active || holding))
    .maxPointers(1)
    .activateAfterLongPress(HOLD_DURATION)
    .onBegin(down)
    .onStart((event) => begin(event, onHold))
    .onUpdate(move)
    .onFinalize(finish);

  return { gesture: Gesture.Race(hold, swipe), headerRef };
}
