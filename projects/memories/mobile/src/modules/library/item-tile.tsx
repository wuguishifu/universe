import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import { StyleSheet, Text, TouchableWithoutFeedback, View } from 'react-native';

import {
  formatDuration,
  formatTakenAt,
  type ItemSelection,
} from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { useColors } from '../theme';

import { LiveBadge } from './live-badge';
import {
  claimOpening,
  measureTile,
  setOpeningRect,
  trackTile,
  useIsShowing,
} from './viewer-transition';

/**
 * A square in an album's grid, opening the item full screen: it grows out of the square, and is left
 * empty while the viewer is showing it (see `viewer-transition`). Holding it down starts selecting
 * with it, and while the grid is selecting a tap selects it instead.
 */
export function ItemTile({
  item,
  slug,
  size,
  selection,
}: {
  item: AlbumItemSummary;
  slug: string;
  size: number;
  selection: ItemSelection;
}) {
  const colors = useColors();
  const router = useRouter();
  const showing = useIsShowing(item.id);
  const track = useMemo(() => trackTile(item.id), [item.id]);
  const selecting = selection.active;
  const selected = selection.has(item.id);
  const open = async () => {
    if (!claimOpening()) return;
    setOpeningRect(await measureTile(item.id));
    router.push({
      pathname: '/albums/[slug]/[itemId]',
      params: { slug, itemId: item.id },
    });
  };
  return (
    <TouchableWithoutFeedback
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={`${describeKind(item)}, ${formatTakenAt(item.takenAt)}`}
      onPress={() => (selecting ? selection.toggle(item) : void open())}
      onLongPress={
        selecting
          ? undefined
          : () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              selection.start(item);
            }
      }
    >
      <View
        ref={track}
        style={{
          width: size,
          height: size,
          backgroundColor: colors.surface,
          overflow: 'hidden',
          borderRadius: 4,
          opacity: showing ? 0 : 1,
        }}
      >
        {item.thumb && (
          <Image
            source={item.thumb.url}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={100}
            recyclingKey={item.id}
          />
        )}
        {item.isLivePhoto && (
          <View style={styles.live}>
            <LiveBadge />
          </View>
        )}
        {item.kind === 'video' && (
          <View style={styles.badge}>
            <SymbolView name="play.fill" size={10} tintColor="#ffffff" />
            {item.durationMs !== null && (
              <Text style={styles.badgeText}>
                {formatDuration(item.durationMs)}
              </Text>
            )}
          </View>
        )}
        {selecting && <SelectionMark selected={selected} />}
      </View>
    </TouchableWithoutFeedback>
  );
}

/** Over a square while selecting: whether it's selected, and dimmed if it is. */
function SelectionMark({ selected }: { selected: boolean }) {
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, selected && styles.selected]}
    >
      <View style={styles.mark}>
        {
          selected ? (
            <SymbolView
              name="checkmark.circle.fill"
              size={22}
              type="palette"
              colors={['#ffffff', '#0a84ff']}
            />
          ) : null
          // <SymbolView name="circle" size={22} tintColor="#ffffff" />
        }
      </View>
    </View>
  );
}

function describeKind(item: AlbumItemSummary) {
  if (item.kind === 'video') return 'Video';
  return item.isLivePhoto ? 'Live Photo' : 'Photo';
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  selected: { backgroundColor: 'rgba(0, 0, 0, 0.35)' },
  // The shadow keeps the empty circle visible on a white photo.
  mark: {
    position: 'absolute',
    right: 4,
    top: 4,
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 0 },
  },
  live: { position: 'absolute', left: 4, top: 4 },
  badge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
