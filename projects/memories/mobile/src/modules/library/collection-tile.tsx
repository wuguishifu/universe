import { useRouter } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatCount } from '@libs/photos-library-client';
import type { Collection } from '@projects/memories-contracts';

import { useColors } from '../theme';

import { CollectionCovers } from './collection-covers';

/** A collection as one square among an album's items. Memoized, as they are (`ItemTile`). */
export const CollectionTile = memo(function CollectionTile({
  collection,
  size,
  waiting,
  disabled,
}: {
  collection: Collection;
  size: number;
  /** Whether to hold off loading its covers. */
  waiting: boolean;
  /** While items are being selected, which it isn't one of. */
  disabled: boolean;
}) {
  const colors = useColors();
  const router = useRouter();
  const { id, title, itemCount } = collection;
  const count = itemCount === 0 ? 'Empty' : formatCount(itemCount, 'item');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, collection, ${count}`}
      disabled={disabled}
      onPress={() =>
        router.navigate({
          pathname: '/collections/[collectionId]',
          params: { collectionId: id },
        })
      }
      style={[
        styles.square,
        {
          width: size,
          height: size,
          backgroundColor: colors.surface,
          opacity: disabled ? 0.35 : 1,
        },
      ]}
    >
      {!waiting && <CollectionCovers collection={collection} />}
      <View style={styles.caption}>
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        <Text numberOfLines={1} style={styles.count}>
          {count}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  square: { overflow: 'hidden', borderRadius: 4 },
  // Always light on dark, whatever's in the photos.
  caption: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 7,
    paddingTop: 28,
    paddingBottom: 6,
    backgroundImage:
      'linear-gradient(to top, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0.55) 55%, rgba(0, 0, 0, 0))',
  },
  title: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  count: { color: 'rgba(255, 255, 255, 0.8)', fontSize: 11 },
});
