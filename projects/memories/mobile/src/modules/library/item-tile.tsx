import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { formatDuration } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { useColors } from '../theme';

import { LiveBadge } from './live-badge';

/**
 * A square in an album's grid, opening the item full screen. On iOS 18+ the item zooms out of the
 * square, and dragging it down shrinks it back in (the system's zoom transition, like Photos).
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
  return (
    <Link
      href={{
        pathname: '/albums/[slug]/[itemId]',
        params: { slug, itemId: item.id },
      }}
      asChild
    >
      <Link.AppleZoom>
        <TouchableOpacity activeOpacity={0.7}>
          <View
            style={{
              width: size,
              height: size,
              backgroundColor: colors.surface,
              overflow: 'hidden',
              borderRadius: 4,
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
      </Link.AppleZoom>
    </Link>
  );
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
