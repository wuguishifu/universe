import {
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import {
  dateStops,
  formatCount,
  formatMonth,
  type ItemSelection,
  type Layout,
  newestAdded,
  placeAt,
  rowKey,
  samePlace,
  squareTop,
  type TimelineSource,
  useTimeline,
} from '@libs/photos-library-client';

import { useColors } from '../../theme';
import { Button, Message } from '../../ui/ui';
import { useUploadTrayInset } from '../../upload/upload-tray';
import { describeLoadError } from '../album-errors';
import { TileSkeletons } from '../grid-skeleton';
import { ItemTile } from '../item-tile';
import { usePullToRefresh } from '../use-pull-to-refresh';
import { useFollowViewer } from '../viewer-transition';
import { useFinishLanding, useLandingScroll } from '../zoom-transition';

import { HEADER_HEIGHT, TOOLBAR_HEIGHT } from './bars';
import { DateScrubber } from './date-scrubber';
import { GRID_SIZES } from './grid-sizes';
import { RowSlots } from './row-slots';
import { useDragSelect } from './use-drag-select';
import { setViewedList } from './viewed-list';

/** Rows this far off screen are there too, so scrolling gently doesn't catch them loading. */
const MARGIN = 600;
/** The rows are worked out again each time the grid has scrolled this far. */
const STEP = 200;
/** A list this many screens tall gets a date scrubber. */
const SCRUBBER_SCREENS = 4;
/** How far apart the scrubber keeps its months, in points: a finger can stop at each. */
const STOP_SPACING = 4;
/** Between the scrubber and the bars at either end. */
const SCRUBBER_MARGIN = 36;

/** What drawing a square that isn't an item takes. */
type OtherSquare = {
  size: number;
  /** Whether to hold off loading its pictures. */
  waiting: boolean;
  /** Whether items are being selected, which it isn't one of. */
  selecting: boolean;
};

/**
 * All of a list as squares, by month, however long it is (`useTimeline`): only the rows on screen
 * exist, and they load once they've stayed there. A long one has a date scrubber down its side. It
 * fills the screen, under the system's bars.
 */
export function TimelineGrid<Other extends { id: string } = never>({
  name,
  source,
  renderOther,
  favorites,
  header,
  empty,
  selection,
  onOpen,
  onRefresh,
}: {
  /** Which grid it is (`viewed-list`), for the viewer over it. */
  name: string;
  /** Give it a `key` that changes with the list. */
  source: TimelineSource<Other>;
  /** Draws a square that isn't an item, for a list that has any. */
  renderOther?: (other: Other, square: OtherSquare) => ReactNode;
  /** Those to mark with a heart, if any. */
  favorites?: ReadonlySet<string>;
  /** Over the squares, scrolling with them. */
  header: ReactNode;
  /** When there's nothing in it. */
  empty: ReactNode;
  selection: ItemSelection;
  /** Opens an item in the viewer. It has to stay the same function. */
  onOpen: (itemId: string) => void;
  /** Refetches what else is on the screen, along with the list, on a pull down. */
  onRefresh?: () => Promise<unknown>;
}) {
  const colors = useColors();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const trayInset = useUploadTrayInset();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const headerRef = useAnimatedRef<View>();
  const [headerHeight, setHeaderHeight] = useState(0);
  /** What's under the header bar, where the grid is scrolled to its top. */
  const topInset = insets.top + HEADER_HEIGHT;

  const scroll = useSharedValue(-topInset);
  const landingScroll = useLandingScroll();
  const onScroll = useAnimatedScrollHandler((event) => {
    scroll.value = event.contentOffset.y;
    landingScroll.value = event.contentOffset.y;
  });
  const [step, setStep] = useState(() => Math.floor(-topInset / STEP));
  useAnimatedReaction(
    () => Math.floor(scroll.value / STEP),
    (now, before) => {
      if (now !== before) scheduleOnRN(setStep, now);
    },
  );

  /**
   * Where the scrubber is dragging it. It goes from month to month quicker than rows can be drawn after
   * it has scrolled to them, so they're drawn first, and only what fits the screen.
   */
  const [scrubbedTo, setScrubbedTo] = useState<number>();
  const margin = scrubbedTo === undefined ? MARGIN : 0;
  const drawnAt =
    scrubbedTo === undefined ? step : Math.floor(scrubbedTo / STEP);

  const {
    timeZone,
    months,
    latest,
    shown,
    layout,
    rows,
    idsOf,
    squaresIn,
    contents,
    isWaiting,
    added,
    showAdded,
    refetch,
    retry,
  } = useTimeline(source, {
    sizes: GRID_SIZES,
    width,
    from: drawnAt * STEP - headerHeight - margin,
    to: (drawnAt + 1) * STEP - headerHeight + height + margin,
  });

  useEffect(() => {
    setViewedList(name, { source, timeZone, shown, latest });
  }, [name, source, timeZone, shown, latest]);
  useEffect(() => () => setViewedList(name, undefined), [name]);

  const bottomInset = insets.bottom + (selection.active ? TOOLBAR_HEIGHT : 0);
  /** The furthest it scrolls. */
  const end = Math.max(
    -topInset,
    headerHeight + layout.height + trayInset + bottomInset - height,
  );
  /** How far to scroll for a part of the grid to be right under the header bar. */
  const offsetFor = (top: number) =>
    Math.min(end, Math.max(-topInset, top + headerHeight - topInset));
  const scrollTo = (offset: number) =>
    scrollRef.current?.scrollTo({ y: offset, animated: false });

  // What's on screen stays where it is when squares above it come or go, or the phone is turned.
  const placed = useRef<Layout>(null);
  const goToNext = useRef<string>(null);
  useLayoutEffect(() => {
    const was = placed.current;
    placed.current = layout;
    if (!was || was === layout) return;
    const target = layout.months.find((m) => m.month === goToNext.current);
    goToNext.current = null;
    const offset = scroll.value + topInset - headerHeight;
    const next = target
      ? target.top
      : offset > 0
        ? samePlace(was, layout, offset)
        : offset;
    if (Math.abs(next - offset) > 0.5) scrollTo(offsetFor(next));
  });
  const onShowAdded = () => {
    goToNext.current = newestAdded(shown, latest) ?? null;
    showAdded();
  };

  useLayoutEffect(() => {
    if (scrubbedTo !== undefined) scrollTo(scrubbedTo);
    // Only once, whatever else changes: `scrollTo` is the same each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrubbedTo]);

  useFollowViewer(name, (position) => {
    const at = placeAt(layout.months, position);
    if (!at) return;
    const top = squareTop(layout, at.month, at.place) + headerHeight;
    const middle = (topInset + height - bottomInset) / 2;
    scrollTo(
      Math.min(end, Math.max(-topInset, top + layout.size / 2 - middle)),
    );
  });

  const dragSelect = useDragSelect({
    selection,
    layout,
    squaresIn,
    listRef: scrollRef,
    headerRef,
  });
  const finishLanding = useFinishLanding();
  const refresh = usePullToRefresh(async () => {
    await Promise.all([refetch(), onRefresh?.()]);
    showAdded();
  });

  const isLong = layout.height > height * SCRUBBER_SCREENS;
  const scrubberTop = topInset + SCRUBBER_MARGIN;
  const scrubberHeight = height - bottomInset - SCRUBBER_MARGIN - scrubberTop;
  const stops = useMemo(
    () =>
      isLong
        ? dateStops(
            layout,
            layout.height - height,
            STOP_SPACING / scrubberHeight,
          )
        : [],
    [isLong, layout, height, scrubberHeight],
  );

  // The rows are drawn a little after it scrolls to them.
  const behind = useAnimatedStyle(() => {
    const past = scroll.value - drawnAt * STEP;
    return { opacity: past < -margin || past > STEP + margin ? 1 : 0 };
  });

  const [slots] = useState(() => new RowSlots());
  const slotOf = slots.assign(rows.map(rowKey));

  let content: ReactNode;
  if (!months.data) {
    content = months.error ? (
      <Message
        title="Couldn't load the photos"
        body={describeLoadError(months.error)}
        action={
          <Button title="Try again" onPress={() => void months.refetch()} />
        }
      />
    ) : (
      <View style={{ paddingTop: GRID_SIZES.firstHeadingHeight }}>
        <TileSkeletons
          columns={layout.columns}
          size={layout.size}
          gap={GRID_SIZES.gap}
        />
      </View>
    );
  } else if (latest.length === 0 && shown.length === 0) {
    content = empty;
  } else {
    content = (
      <View style={{ height: layout.height }}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, behind]}
        >
          <Blocks layout={layout} />
        </Animated.View>
        {rows.map((row) => {
          const place = { top: row.top, height: row.height };
          const key = slotOf.get(rowKey(row));
          if (row.type === 'heading') {
            return (
              <View key={`heading ${key}`} style={[styles.heading, place]}>
                <Text
                  accessibilityRole="header"
                  style={[styles.month, { color: colors.text }]}
                >
                  {formatMonth(row.month)}
                </Text>
              </View>
            );
          }
          const ids = idsOf.get(row.month);
          return (
            <View key={`squares ${key}`} style={[styles.row, place]}>
              {Array.from({ length: row.end - row.start }, (_, i) => {
                const id = ids?.[row.start + i]?.id;
                const square = id === undefined ? undefined : contents.get(id);
                const waiting = id !== undefined && isWaiting(row, id);
                if (square?.type === 'other') {
                  return (
                    <Fragment key={i}>
                      {renderOther?.(square.other, {
                        size: layout.size,
                        waiting,
                        selecting: selection.active,
                      })}
                    </Fragment>
                  );
                }
                return (
                  <ItemTile
                    key={i}
                    listName={name}
                    item={square?.item}
                    size={layout.size}
                    waiting={waiting}
                    favorite={id !== undefined && !!favorites?.has(id)}
                    selecting={selection.active}
                    selected={id !== undefined && selection.has(id)}
                    onSelect={selection.toggle}
                    onOpen={onOpen}
                  />
                );
              })}
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.fill}>
      <GestureDetector gesture={dragSelect.gesture}>
        <Animated.ScrollView
          ref={scrollRef}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentInsetAdjustmentBehavior="automatic"
          // The scrubber says where it is.
          showsVerticalScrollIndicator={stops.length <= 1}
          // A drag selecting scrolls to either end of the grid, which are under the bars: without this
          // it can't go past the content's own edges.
          scrollToOverflowEnabled
          contentContainerStyle={[styles.content, { paddingBottom: trayInset }]}
          refreshControl={<RefreshControl {...refresh} />}
          // A viewer's item still shrinking into its square when the grid moves lands at once.
          onScrollBeginDrag={finishLanding}
        >
          <View
            ref={headerRef}
            // Measured: it has to be a view of its own.
            collapsable={false}
            onLayout={(event) =>
              setHeaderHeight(event.nativeEvent.layout.height)
            }
          >
            {header}
          </View>
          {content}
        </Animated.ScrollView>
      </GestureDetector>
      {stops.length > 1 && (
        <DateScrubber
          stops={stops}
          offsets={stops.map(({ month }) => offsetFor(month.top))}
          end={end}
          scroll={scroll}
          top={scrubberTop}
          height={scrubberHeight}
          onScrollTo={(offset, dragging) =>
            dragging ? setScrubbedTo(offset) : scrollTo(offset)
          }
          onDragEnd={() => {
            setStep(drawnAt);
            setScrubbedTo(undefined);
          }}
        />
      )}
      <View
        pointerEvents="box-none"
        style={[styles.notices, { top: topInset + 8 }]}
      >
        {added > 0 && (
          <Notice
            title={formatCount(added, 'new item')}
            onPress={onShowAdded}
          />
        )}
        {retry && (
          <Notice title="Some didn’t load. Try again" onPress={retry} />
        )}
      </View>
    </GestureHandlerRootView>
  );
}

/** Each month's squares as one, and those of a last row that isn't full, for where rows aren't drawn yet. */
const Blocks = memo(function Blocks({ layout }: { layout: Layout }) {
  const colors = useColors();
  const { columns, size, sizes } = layout;
  return layout.months.map((month) => {
    const top = squareTop(layout, month, 0);
    const lastRow = squareTop(layout, month, month.count);
    const left = month.count % columns;
    return (
      <Fragment key={month.month}>
        {lastRow > top && (
          <View
            style={[
              styles.block,
              {
                top,
                height: lastRow - top - sizes.gap,
                right: 0,
                backgroundColor: colors.surface,
              },
            ]}
          />
        )}
        {left > 0 && (
          <View
            style={[
              styles.block,
              {
                top: lastRow,
                height: size,
                width: left * (size + sizes.gap) - sizes.gap,
                backgroundColor: colors.surface,
              },
            ]}
          />
        )}
      </Fragment>
    );
  });
});

/** Something to say about the grid, over it: it takes no room, so it moves nothing. */
function Notice({ title, onPress }: { title: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.notice,
        { backgroundColor: colors.primary, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[styles.noticeText, { color: colors.onPrimary }]}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  heading: {
    position: 'absolute',
    left: 16,
    right: 16,
    justifyContent: 'flex-end',
    paddingBottom: 8,
  },
  month: { fontSize: 18, fontWeight: '700' },
  row: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    gap: GRID_SIZES.gap,
  },
  block: { position: 'absolute', left: 0 },
  notices: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 8,
  },
  notice: {
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  noticeText: { fontSize: 14, fontWeight: '600' },
});
