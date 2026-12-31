import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { memo, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  type DateStop,
  formatMonth,
  yearsOf,
} from '@libs/photos-library-client';

import { useColors } from '../../theme';

/** How long the handle stays once scrolling stops. */
const LINGER_MS = 1500;
const SLIDE_MS = 200;
const HANDLE_WIDTH = 40;
const HANDLE_HEIGHT = 52;
/** Years closer than this on the bar would run into each other. */
const YEAR_SPACING = 34;

/**
 * A handle down the right side, there while the grid scrolls. Dragging it goes from month to month that
 * has anything in it, with a tick for each, and shows the years down the bar.
 */
export function DateScrubber({
  stops,
  offsets,
  end,
  scroll,
  top,
  height,
  onScrollTo,
  onDragEnd,
}: {
  stops: readonly DateStop[];
  /** How far the grid is scrolled at each stop, and at most. */
  offsets: readonly number[];
  end: number;
  scroll: SharedValue<number>;
  /** Where the bar is on screen. The middle of the handle goes from one end of it to the other. */
  top: number;
  height: number;
  /** Scrolls the grid there: to one stop after another while it's dragged, until `onDragEnd`. */
  onScrollTo: (offset: number, dragging: boolean) => void;
  onDragEnd: () => void;
}) {
  const colors = useColors();
  const at = useMemo(() => stops.map((stop) => stop.at), [stops]);
  const years = useMemo(
    () => yearsOf(stops, YEAR_SPACING / height),
    [stops, height],
  );
  /** The stop it's dragged to, while it is. */
  const [picked, setPicked] = useState<number>();

  const pick = (index: number) => {
    void Haptics.selectionAsync();
    setPicked(index);
    onScrollTo(offsets[index] ?? 0, true);
  };

  const awake = useSharedValue(false);
  /** 1 once it's all there, and 0 off the side, where it takes no touches. */
  const there = useSharedValue(0);
  const linger = useSharedValue(0);
  const dragging = useSharedValue(false);
  /** Where the handle is on the bar while it's dragged, and where it was picked up from its middle. */
  const finger = useSharedValue(0);
  const grip = useSharedValue(0);
  const pickedAt = useSharedValue(-1);

  /** Where the grid's scrolled to on the bar: between the stops either side of it. */
  const scrolledAt = (offset: number) => {
    'worklet';
    let low = 0;
    let high = offsets.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((offsets[middle] ?? 0) <= offset) low = middle + 1;
      else high = middle;
    }
    if (low === 0) return 0;
    const from = offsets[low - 1] ?? 0;
    const to = offsets[low] ?? end;
    const fromAt = at[low - 1] ?? 0;
    const toAt = at[low] ?? 1;
    if (to <= from) return toAt;
    return Math.min(
      1,
      fromAt + ((offset - from) / (to - from)) * (toAt - fromAt),
    );
  };
  const nearest = (position: number) => {
    'worklet';
    let best = 0;
    for (let i = 1; i < at.length; i++) {
      if (
        Math.abs((at[i] ?? 0) - position) < Math.abs((at[best] ?? 0) - position)
      ) {
        best = i;
      }
    }
    return best;
  };

  const stay = () => {
    'worklet';
    if (!awake.value) {
      awake.value = true;
      there.value = withTiming(1, { duration: SLIDE_MS });
    }
    linger.value = 0;
    linger.value = withTiming(1, { duration: LINGER_MS }, (finished) => {
      if (!finished || dragging.value) return;
      awake.value = false;
      there.value = withTiming(0, { duration: SLIDE_MS });
    });
  };
  useAnimatedReaction(
    () => scroll.value,
    (now, before) => {
      if (before !== null && now !== before) stay();
    },
  );

  const goTo = (index: number) => {
    'worklet';
    if (index === pickedAt.value) return;
    pickedAt.value = index;
    scheduleOnRN(pick, index);
  };
  const gesture = Gesture.Pan()
    .minDistance(0)
    .maxPointers(1)
    .onBegin((event) => {
      const now = scrolledAt(scroll.value);
      finger.value = now;
      grip.value = now * height - event.absoluteY;
      dragging.value = true;
      pickedAt.value = nearest(now);
      stay();
      scheduleOnRN(setPicked, pickedAt.value);
    })
    .onUpdate((event) => {
      finger.value = Math.min(
        1,
        Math.max(0, (event.absoluteY + grip.value) / height),
      );
      goTo(nearest(finger.value));
    })
    .onFinalize(() => {
      if (!dragging.value) return;
      dragging.value = false;
      pickedAt.value = -1;
      stay();
      scheduleOnRN(setPicked, undefined);
      scheduleOnRN(onDragEnd);
    });

  const handleStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY:
          (dragging.value ? finger.value : scrolledAt(scroll.value)) * height -
          HANDLE_HEIGHT / 2,
      },
      { translateX: (1 - there.value) * (HANDLE_WIDTH + 8) },
    ],
  }));

  const step = (by: number) => {
    const current = nearest(scrolledAt(scroll.value));
    const next = Math.min(stops.length - 1, Math.max(0, current + by));
    onScrollTo(offsets[next] ?? 0, false);
  };
  const month = picked === undefined ? undefined : stops[picked]?.month.month;

  return (
    <View pointerEvents="box-none" style={[styles.bar, { top, height }]}>
      {picked !== undefined && (
        <Animated.View
          pointerEvents="none"
          entering={FadeIn.duration(SLIDE_MS)}
          exiting={FadeOut.duration(SLIDE_MS)}
          style={styles.years}
        >
          {years.map((stop) => (
            <Year
              key={stop.year}
              year={stop.year}
              top={stop.at * height}
              finger={finger}
              height={height}
            />
          ))}
        </Animated.View>
      )}
      <Animated.View
        pointerEvents="box-none"
        style={[styles.handleRow, handleStyle]}
      >
        {month !== undefined && (
          <View
            pointerEvents="none"
            style={[
              styles.pill,
              styles.month,
              { backgroundColor: colors.primary, borderColor: colors.primary },
            ]}
          >
            <Text style={[styles.monthText, { color: colors.onPrimary }]}>
              {formatMonth(month)}
            </Text>
          </View>
        )}
        <GestureDetector gesture={gesture}>
          <Animated.View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Date"
            accessibilityActions={[
              { name: 'increment' },
              { name: 'decrement' },
            ]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) =>
              step(actionName === 'increment' ? 1 : -1)
            }
            hitSlop={{ left: 12, top: 8, bottom: 8 }}
            style={[
              styles.handle,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <SymbolView
              name="chevron.up.chevron.down"
              size={18}
              tintColor={colors.muted}
            />
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}

/** A year beside the bar, out of the way of the month next to the handle. */
const Year = memo(function Year({
  year,
  top,
  finger,
  height,
}: {
  year: string;
  top: number;
  finger: SharedValue<number>;
  height: number;
}) {
  const colors = useColors();
  const style = useAnimatedStyle(() => ({
    opacity: withTiming(
      Math.abs(finger.value * height - top) < YEAR_SPACING ? 0 : 1,
      { duration: 100 },
    ),
  }));
  return (
    <Animated.View
      style={[
        styles.pill,
        styles.year,
        { top, backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
    >
      <Text style={[styles.yearText, { color: colors.text }]}>{year}</Text>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  bar: { position: 'absolute', right: 0, left: 0 },
  years: { ...StyleSheet.absoluteFill },
  pill: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    height: 28,
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.15,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  year: { position: 'absolute', right: HANDLE_WIDTH + 24, marginTop: -14 },
  yearText: {
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  month: { height: 36, paddingHorizontal: 16, marginRight: 16 },
  monthText: { fontSize: 16, fontWeight: '600' },
  handleRow: {
    position: 'absolute',
    top: 0,
    right: 0,
    height: HANDLE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  handle: {
    width: HANDLE_WIDTH,
    height: HANDLE_HEIGHT,
    borderTopLeftRadius: HANDLE_HEIGHT / 2,
    borderBottomLeftRadius: HANDLE_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderRightWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
});
