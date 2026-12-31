import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useMemo } from 'react';
import { StyleSheet, Text, TouchableWithoutFeedback, View } from 'react-native';

import { formatDuration, formatTakenAt } from '@libs/photos-library-client';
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
 * A square in a grid, opening the item full screen: it grows out of the square, and is left
 * empty while the viewer is showing it (see `viewer-transition`). Holding it down starts selecting
 * with it, and while the grid is selecting a tap selects it instead.
 *
 * Memoized: a drag across the grid changes what's selected many times a second, and only the squares
 * it changes should draw again. Without an item yet it's only the square, and the same one shows
 * another item once the grid scrolls (`RowSlots`).
 */
export const ItemTile = memo(function ItemTile({
  listName,
  item,
  size,
  waiting,
  favorite,
  selecting,
  selected,
  onSelect,
  onOpen,
}: {
  /** The grid it's in (`viewed-list`). */
  listName: string;
  /** Missing until it's loaded. */
  item: AlbumItemSummary | undefined;
  size: number;
  /** Whether to hold off loading its thumbnail. */
  waiting: boolean;
  /** Whether to mark it as one of the user's favorites. */
  favorite: boolean;
  /** Whether the grid is selecting, and this is selected. */
  selecting: boolean;
  selected: boolean;
  /** Selects it, or unselects it. */
  onSelect: (item: AlbumItemSummary) => void;
  /** Opens it in the viewer, once it's known where from. */
  onOpen: (itemId: string) => void;
}) {
  const colors = useColors();
  const itemId = item?.id;
  const showing = useIsShowing(listName, itemId);
  const track = useMemo(
    () => (itemId === undefined ? undefined : trackTile(listName, itemId)),
    [listName, itemId],
  );
  if (!item) {
    return (
      <View
        style={[
          styles.square,
          { width: size, height: size, backgroundColor: colors.surface },
        ]}
      />
    );
  }
  const open = async () => {
    if (!claimOpening()) return;
    setOpeningRect(await measureTile(listName, item.id));
    onOpen(item.id);
  };
  return (
    <TouchableWithoutFeedback
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={`${describeKind(item)}, ${formatTakenAt(item.takenAt)}${favorite ? ', favorite' : ''}`}
      onPress={() => (selecting ? onSelect(item) : void open())}
    >
      <View
        ref={track}
        style={[
          styles.square,
          {
            width: size,
            height: size,
            backgroundColor: colors.surface,
            opacity: showing ? 0 : 1,
          },
        ]}
      >
        {item.thumb && !waiting && (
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
        {favorite && (
          <View style={styles.favorite}>
            <SymbolView name="heart.fill" size={12} tintColor="#ffffff" />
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
});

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
  square: { overflow: 'hidden', borderRadius: 4 },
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
  favorite: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    padding: 3,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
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
