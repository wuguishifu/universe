import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import Animated, { type AnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatDay, formatTime } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { FavoriteButton } from './favorite-button';
import { LiveBadge } from './live-badge';
import { SaveButton } from './save-button';

const BUTTON_SIZE = 44;

/**
 * The viewer's header, drawn by the viewer rather than the stack's so it can fade as the item is
 * dragged closed: back, when it was taken, whether it's a Live Photo, its heart if the user uploaded it,
 * and saving it to Photos.
 */
export function ViewerChrome({
  item,
  inFavorites,
  shown,
  onBack,
  style,
}: {
  item: AlbumItemSummary | undefined;
  /** Whether it's over the favorites. */
  inFavorites: boolean;
  /** Hidden, it's faded out (`style`) and lets touches through. */
  shown: boolean;
  onBack: () => void;
  style: AnimatedStyle<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      pointerEvents={shown ? 'box-none' : 'none'}
      style={[styles.chrome, { paddingTop: insets.top }, style]}
    >
      <View style={styles.bar} pointerEvents="box-none">
        <View style={styles.side} pointerEvents="box-none">
          <Glass>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onBack}
              style={styles.button}
            >
              <SymbolView
                name="chevron.left"
                size={20}
                weight="semibold"
                tintColor="#ffffff"
              />
            </Pressable>
          </Glass>
          {item?.isLivePhoto && <LiveBadge label />}
        </View>
        <View style={styles.taken} accessible>
          <Text style={styles.day} numberOfLines={1}>
            {item && formatDay(item.takenAt)}
          </Text>
          <Text style={styles.time} numberOfLines={1}>
            {item && formatTime(item.takenAt)}
          </Text>
        </View>
        <View style={[styles.side, styles.end]} pointerEvents="box-none">
          {item && (
            <Glass>
              {item.canDelete && (
                <FavoriteButton
                  item={item}
                  leavesList={inFavorites}
                  style={styles.button}
                />
              )}
              <View style={styles.button}>
                <SaveButton itemId={item.id} />
              </View>
            </Glass>
          )}
        </View>
      </View>
    </Animated.View>
  );
}

/** Round glass around a button, or a few, as the system's headers have, or dark before iOS 26. */
function Glass({ children }: { children: ReactNode }) {
  return (
    <GlassView
      isInteractive
      colorScheme="dark"
      style={[styles.glass, !isLiquidGlassAvailable() && styles.noGlass]}
    >
      {children}
    </GlassView>
  );
}

const styles = StyleSheet.create({
  chrome: { position: 'absolute', top: 0, left: 0, right: 0 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 4,
    gap: 8,
  },
  side: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  end: { justifyContent: 'flex-end' },
  taken: { alignItems: 'center', flexShrink: 1 },
  day: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
  time: { color: 'rgba(255, 255, 255, 0.8)', fontSize: 12 },
  glass: {
    flexDirection: 'row',
    height: BUTTON_SIZE,
    borderRadius: BUTTON_SIZE / 2,
    overflow: 'hidden',
  },
  noGlass: { backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  button: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
