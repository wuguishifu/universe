import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions, type View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import type Animated from 'react-native-reanimated';
import {
  type AnimatedRef,
  measure,
  scrollTo,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import {
  type ItemSelection,
  type Layout,
  placeAt,
  squareTop,
  type TimelineSquare,
} from '@libs/photos-library-client';

import { HEADER_HEIGHT, TOOLBAR_HEIGHT } from './bars';

/** How far sideways a finger goes to start selecting, or up or down to scroll instead. */
const DECIDE_DISTANCE = 10;
/** How long a finger stays down to start selecting, in milliseconds. */
const HOLD_DURATION = 500;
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
 * The list gets `gesture`, and what's above the grid in it is `headerRef`'s. The list has to fill the
 * screen, and have `scrollToOverflowEnabled`.
 */
export function useDragSelect({
  selection,
  layout,
  squaresIn,
  listRef,
  headerRef,
}: {
  selection: ItemSelection;
  layout: Layout;
  /** Which squares a month has, even one that's been scrolled past. */
  squaresIn: (month: string) => Promise<readonly TimelineSquare[]>;
  listRef: AnimatedRef<Animated.ScrollView>;
  headerRef: AnimatedRef<View>;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const top = insets.top + HEADER_HEIGHT;
  const bottom = height - insets.bottom - TOOLBAR_HEIGHT;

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
  /** The position (`placeAt`) of the square last dragged to, or -1 when nothing's being dragged. */
  const at = useSharedValue(-1);

  const { columns, size, height: gridHeight } = layout;
  const pitch = size + layout.sizes.gap;
  /** Each month's first row, how many squares it has, and how many come before it. */
  const months = useMemo(() => {
    let before = 0;
    return layout.months.map((month) => {
      const found = {
        top: squareTop(layout, month, 0),
        count: month.count,
        before,
      };
      before += month.count;
      return found;
    });
  }, [layout]);
  /**
   * The position of the square at a point on screen, or -1 if it isn't on one. With `near`, the last
   * one before a point that isn't, or the first of them all.
   */
  const positionAt = (x: number, y: number, near: boolean) => {
    'worklet';
    const down = y + scroll.value - headerHeight.value;
    let low = 0;
    let high = months.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((months[middle]?.top ?? 0) <= down) low = middle + 1;
      else high = middle;
    }
    const month = months[low - 1];
    if (!month) return near && months.length > 0 ? 0 : -1;
    const column = Math.min(columns - 1, Math.max(0, Math.floor(x / pitch)));
    const place = Math.floor((down - month.top) / pitch) * columns + column;
    if (place < month.count) return month.before + place;
    return near ? month.before + month.count - 1 : -1;
  };

  // The drag outlives the render it started in: what's in the grid can change as it scrolls.
  const latest = useRef({ layout, selection, squaresIn });
  useEffect(() => {
    latest.current = { layout, selection, squaresIn };
  });
  /** The month the drag started in, and the last move, for the next to wait for. */
  const from = useRef<string>(undefined);
  const moving = useRef<{ position: number; done?: Promise<void> }>(undefined);

  // Once selecting stops, a move still waiting for its squares would start it again.
  const { active } = selection;
  useEffect(() => {
    if (active) return;
    from.current = undefined;
    moving.current = undefined;
  }, [active]);

  /**
   * Selects from where the drag started to here. Which squares are between may have to be asked for, if
   * the grid went past them quickly: then only the last place it was dragged to counts.
   */
  const selectTo = async (move: { position: number }) => {
    const { layout: grid, squaresIn: read } = latest.current;
    const to = placeAt(grid.months, move.position);
    if (!to || from.current === undefined) return;
    const newest =
      from.current > to.month.month ? from.current : to.month.month;
    const oldest =
      from.current > to.month.month ? to.month.month : from.current;
    const between = grid.months.filter(
      ({ month }) => month <= newest && month >= oldest,
    );
    const squares = between.every(({ ids }) => ids)
      ? between.map(({ ids = [] }) => ids)
      : await Promise.all(between.map(({ month }) => read(month)));
    if (moving.current !== move) return;
    const item = squares[between.indexOf(to.month)]?.[to.place];
    if (!item) return;
    latest.current.selection.dragTo(
      item,
      squares.flat().filter(({ selectable }) => selectable !== false),
    );
  };
  const onMove = (position: number) => {
    const move: typeof moving.current = { position };
    moving.current = move;
    // If a month can't be read, what's selected stays as it was: a range with a gap off screen would be
    // easy to miss.
    move.done = selectTo(move).catch(() => undefined);
  };
  const itemAt = (position: number) => {
    const found = placeAt(latest.current.layout.months, position);
    const item = found?.month.ids?.[found.place];
    return found && item && item.selectable !== false
      ? { month: found.month, item }
      : undefined;
  };
  const onStart = (position: number) => {
    const found = itemAt(position);
    if (!found) return;
    const { item } = found;
    from.current = found.month.month;
    moving.current = undefined;
    latest.current.selection.startDrag(item);
    autoScroll.setActive(true);
  };
  // The touch that started selecting, which `hold` is kept on for until it's over.
  const [holding, setHolding] = useState(false);
  const onHold = (position: number) => {
    if (!itemAt(position)) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setHolding(true);
    onStart(position);
  };
  const onEnd = async () => {
    autoScroll.setActive(false);
    setHolding(false);
    const last = moving.current;
    await last?.done;
    // Another drag may have started meanwhile.
    if (moving.current !== last) return;
    from.current = undefined;
    latest.current.selection.endDrag();
  };

  const follow = () => {
    'worklet';
    const position = positionAt(fingerX.value, fingerY.value, true);
    if (position === at.value) return;
    at.value = position;
    scheduleOnRN(onMove, position);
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
    const last = headerHeight.value + gridHeight - bottom;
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
    started: (position: number) => void,
  ) => {
    'worklet';
    const header = measure(headerRef);
    if (!header) return;
    headerHeight.value = header.height;
    scroll.value = -header.pageY;
    const position = positionAt(downX.value, downY.value, false);
    if (position < 0) return;
    at.value = position;
    scheduleOnRN(started, position);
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
    .enabled(months.length > 0 && (!selection.active || holding))
    .maxPointers(1)
    .activateAfterLongPress(HOLD_DURATION)
    .onBegin(down)
    .onStart((event) => begin(event, onHold))
    .onUpdate(move)
    .onFinalize(finish);

  return { gesture: Gesture.Race(hold, swipe) };
}
