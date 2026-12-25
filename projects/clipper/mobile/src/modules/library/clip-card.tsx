import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatDuration, formatRecordedDate } from '@projects/clipper-client';
import type { LibraryCut } from '@projects/clipper-contracts';

import { useColors } from '../theme';

/** A clip in the library. In a search, with the line of it that matched, which it opens at. */
export const ClipCard = memo(function ClipCard({
  cut,
  onExpired,
}: {
  cut: LibraryCut;
  /** Called when the thumbnail fails, as its signed URL may have expired. */
  onExpired: () => void;
}) {
  const colors = useColors();
  const router = useRouter();
  const recorded = cut.recordedAt && formatRecordedDate(cut.recordedAt);
  const details = [cut.game, recorded].filter(Boolean).join(' · ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[cut.title, details].filter(Boolean).join(', ')}
      onPress={() =>
        router.push({
          pathname: '/clips/[cutId]',
          params: {
            cutId: cut.cutId,
            ...(cut.match && { t: String(cut.match.startMs / 1000) }),
          },
        })
      }
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={[styles.thumbnail, { backgroundColor: colors.surface }]}>
        <Image
          // By the clip, not its signed URL, which changes while the picture doesn't.
          source={{ uri: cut.thumbnailUrl, cacheKey: `cut-${cut.cutId}` }}
          recyclingKey={cut.cutId}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={onExpired}
        />
        {cut.visibility === 'private' && (
          <View style={[styles.badge, styles.topLeft]}>
            <SymbolView name="lock.fill" size={12} tintColor="#ffffff" />
          </View>
        )}
        {cut.durationSec !== null && (
          <View style={[styles.badge, styles.bottomRight]}>
            <Text style={styles.duration}>
              {formatDuration(cut.durationSec)}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.text}>
        <Text numberOfLines={2} style={[styles.title, { color: colors.text }]}>
          {cut.title}
        </Text>
        {details !== '' && (
          <Text
            numberOfLines={1}
            style={[styles.details, { color: colors.muted }]}
          >
            {details}
          </Text>
        )}
        {cut.match && (
          <Text
            numberOfLines={2}
            style={[styles.match, { color: colors.text }]}
          >
            <Text style={{ color: colors.muted }}>
              {formatDuration(cut.match.startMs / 1000)}{' '}
            </Text>
            “{cut.match.text}”
          </Text>
        )}
      </View>
    </Pressable>
  );
});

/** A card not loaded yet, the size it'll be. */
export function ClipCardSkeleton() {
  const colors = useColors();
  return (
    <View style={styles.card}>
      <View style={[styles.thumbnail, { backgroundColor: colors.surface }]} />
      <View style={[styles.line, { backgroundColor: colors.surface }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8 },
  pressed: { opacity: 0.7 },
  thumbnail: { aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden' },
  badge: {
    position: 'absolute',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  topLeft: { top: 8, left: 8 },
  bottomRight: { right: 8, bottom: 8 },
  duration: { color: '#ffffff', fontSize: 12, fontVariant: ['tabular-nums'] },
  text: { gap: 2 },
  title: { fontSize: 16, fontWeight: '600' },
  details: { fontSize: 14 },
  match: { fontSize: 14, marginTop: 2 },
  line: { height: 18, width: '70%', borderRadius: 4 },
});
