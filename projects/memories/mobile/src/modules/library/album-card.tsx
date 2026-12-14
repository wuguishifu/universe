import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  displayTitle,
  formatDateRange,
  formatDay,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { useColors } from '../theme';

import { TextSkeleton } from './grid-skeleton';

/** An album in the list: its cover, title, dates and size. */
export function AlbumCard({ album, width }: { album: Album; width: number }) {
  const colors = useColors();
  const dates =
    formatDateRange(album.startAt, album.endAt) ??
    formatDay(album.happenedAt ?? album.addedAt);

  return (
    <Link
      href={{ pathname: '/albums/[slug]', params: { slug: album.slug } }}
      asChild
    >
      <Pressable
        style={({ pressed }) => [{ width, opacity: pressed ? 0.7 : 1 }]}
      >
        <View
          style={[
            styles.cover,
            { width, height: width, backgroundColor: colors.surface },
          ]}
        >
          {album.cover ? (
            <Image
              source={album.cover.url}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={150}
              recyclingKey={album.id}
            />
          ) : (
            <SymbolView
              name="photo.on.rectangle"
              size={36}
              tintColor={colors.muted}
            />
          )}
        </View>
        <Text numberOfLines={2} style={[styles.title, { color: colors.text }]}>
          {displayTitle(album.title)}
        </Text>
        <Text numberOfLines={1} style={[styles.meta, { color: colors.muted }]}>
          {dates}
        </Text>
      </Pressable>
    </Link>
  );
}

/** A card not loaded yet, laid out as `AlbumCard` is: wrap rows of them in a `Pulse`. */
export function AlbumCardSkeleton({ width }: { width: number }) {
  const colors = useColors();
  return (
    <View style={{ width }}>
      <View
        style={[
          styles.cover,
          { width, height: width, backgroundColor: colors.surface },
        ]}
      />
      <View style={styles.skeletonLine}>
        <TextSkeleton sample="An album's title" style={styles.title} />
      </View>
      <View style={styles.skeletonLine}>
        <TextSkeleton sample="Jan 1 – 12, 2026" style={styles.meta} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Its text is only as wide as its sample, not the card.
  skeletonLine: { alignItems: 'flex-start' },
  cover: {
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15, fontWeight: '600', marginTop: 8 },
  meta: { fontSize: 13, marginTop: 2 },
});
