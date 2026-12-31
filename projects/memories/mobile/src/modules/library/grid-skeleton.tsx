import { type ReactNode, useEffect } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useColors } from '../theme';

import { GRID_SIZES } from './timeline/grid-sizes';

/** One way of a pulse: from full to faint, or back. */
const PULSE_MS = 900;

/**
 * Stands in for something loading, the size it'll be once it's there: a gentle pulse in the color
 * tiles have before their image.
 */
export function Pulse({ children }: { children: ReactNode }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = withRepeat(
      withTiming(0.5, { duration: PULSE_MS }),
      -1,
      true,
    );
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** A line of text not loaded yet: as tall as the text, as wide as `sample`. */
export function TextSkeleton({
  sample,
  style,
}: {
  sample: string;
  /** The real text's font and spacing. */
  style?: TextStyle;
}) {
  const colors = useColors();
  return (
    <Text
      // Laid out like the real text, so swapping it in moves nothing.
      style={[
        style,
        styles.text,
        { color: 'transparent', backgroundColor: colors.surface },
      ]}
      accessibilityElementsHidden
    >
      {sample}
    </Text>
  );
}

/** Rows of grid squares not loaded yet, as many as fill the screen. */
export function TileSkeletons({
  columns,
  size,
  gap,
}: {
  columns: number;
  size: number;
  gap: number;
}) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const count = Math.ceil(height / (size + gap)) * columns;
  return (
    <Pulse>
      <View style={[styles.tiles, { gap }]}>
        {Array.from({ length: count }, (_, i) => (
          <View
            key={i}
            style={[
              styles.tile,
              { width: size, height: size, backgroundColor: colors.surface },
            ]}
          />
        ))}
      </View>
    </Pulse>
  );
}

/**
 * An album's grid before anything of it has loaded: its header line and squares where they'll be,
 * under the transparent header as the real list is (`contentInsetAdjustmentBehavior`).
 */
export function GridSkeleton({
  header,
}: {
  /** The line above the grid, laid out as the real one is. */
  header: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const { gap } = GRID_SIZES;
  const columns = GRID_SIZES.columnsFor(width);
  const size = (width - gap * (columns - 1)) / columns;
  return (
    <ScrollView
      scrollEnabled={false}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ gap }}
    >
      {header}
      <TileSkeletons columns={columns} size={size} gap={gap} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  text: { borderRadius: 4, overflow: 'hidden' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { borderRadius: 4 },
});
