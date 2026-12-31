import { type Href, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { useColors } from '../theme';

import { Pulse, TextSkeleton } from './grid-skeleton';

/** How a list of cards is laid out. */
export const CARD_COLUMNS = 2;
const PADDING = 16;
const GAP = 16;
const ROW_GAP = 24;

export function useCardWidth() {
  const { width } = useWindowDimensions();
  return (width - PADDING * 2 - GAP * (CARD_COLUMNS - 1)) / CARD_COLUMNS;
}

/** Something to open in a list: its cover, title, and a few words on it. */
export function CoverCard({
  href,
  width,
  cover,
  title,
  lines,
}: {
  href: Href;
  width: number;
  cover: ReactNode;
  title: string;
  lines: string[];
}) {
  const colors = useColors();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.navigate(href)}
      style={({ pressed }) => [{ width, opacity: pressed ? 0.7 : 1 }]}
    >
      <View
        style={[
          styles.cover,
          { width, height: width, backgroundColor: colors.surface },
        ]}
      >
        {cover}
      </View>
      <Text numberOfLines={2} style={[styles.title, { color: colors.text }]}>
        {title}
      </Text>
      {lines.map((line, i) => (
        <Text
          key={i}
          numberOfLines={1}
          style={[styles.line, { color: colors.muted }]}
        >
          {line}
        </Text>
      ))}
    </Pressable>
  );
}

/** A screen of cards not loaded yet, laid out as the list will be, so nothing moves when it arrives. */
export function CardSkeletons({ lines }: { lines: number }) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const width = useCardWidth();
  const rows = Math.ceil(height / (width + 60 + ROW_GAP));
  return (
    <Pulse>
      <View style={styles.skeletonRows}>
        {Array.from({ length: rows }, (_, row) => (
          <View key={row} style={[styles.skeletonRow, cardListStyles.row]}>
            {Array.from({ length: CARD_COLUMNS }, (_, column) => (
              <View key={column} style={{ width }}>
                <View
                  style={[
                    styles.cover,
                    { width, height: width, backgroundColor: colors.surface },
                  ]}
                />
                <View style={styles.skeletonLine}>
                  <TextSkeleton
                    sample="An album's title"
                    style={styles.title}
                  />
                </View>
                {Array.from({ length: lines }, (_, line) => (
                  <View key={line} style={styles.skeletonLine}>
                    <TextSkeleton
                      sample="Jan 1 – 12, 2026"
                      style={styles.line}
                    />
                  </View>
                ))}
              </View>
            ))}
          </View>
        ))}
      </View>
    </Pulse>
  );
}

export const cardListStyles = StyleSheet.create({
  content: { padding: PADDING, gap: ROW_GAP, flexGrow: 1 },
  row: { gap: GAP },
});

const styles = StyleSheet.create({
  cover: {
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15, fontWeight: '600', marginTop: 8 },
  line: { fontSize: 13, marginTop: 2 },
  skeletonRows: { gap: ROW_GAP },
  skeletonRow: { flexDirection: 'row' },
  // Its text is only as wide as its sample, not the card.
  skeletonLine: { alignItems: 'flex-start' },
});
