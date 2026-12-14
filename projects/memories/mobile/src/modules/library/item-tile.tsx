import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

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
 * A square in an album's grid, opening the item full screen: it grows out of the square, and is left
 * empty while the viewer is showing it (see `viewer-transition`).
 */
export function ItemTile({
  item,
  slug,
  size,
}: {
  item: AlbumItemSummary;
  slug: string;
  size: number;
}) {
  const colors = useColors();
  const router = useRouter();
  const showing = useIsShowing(item.id);
  const track = useMemo(() => trackTile(item.id), [item.id]);
  const open = async () => {
    if (!claimOpening()) return;
    setOpeningRect(await measureTile(item.id));
    router.push({
      pathname: '/albums/[slug]/[itemId]',
      params: { slug, itemId: item.id },
    });
  };
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${describeKind(item)}, ${formatTakenAt(item.takenAt)}`}
      onPress={() => void open()}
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
      </View>
    </TouchableOpacity>
  );
}

function describeKind(item: AlbumItemSummary) {
  if (item.kind === 'video') return 'Video';
  return item.isLivePhoto ? 'Live Photo' : 'Photo';
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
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
