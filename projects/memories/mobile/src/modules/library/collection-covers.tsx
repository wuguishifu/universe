import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';

import type { Collection } from '@projects/memories-contracts';

import { useColors } from '../theme';

/** A collection's first few thumbnails, side by side, filling its box: what tells it from a photo. */
export function CollectionCovers({
  collection: { id, covers },
}: {
  collection: Pick<Collection, 'id' | 'covers'>;
}) {
  const colors = useColors();
  if (covers.length === 0) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.empty]}>
        <SymbolView
          name="photo.on.rectangle"
          size={30}
          tintColor={colors.muted}
        />
      </View>
    );
  }
  // Two columns, of two each: with three, the first has a column to itself.
  const inFirst = covers.length > 3 ? 2 : 1;
  const columns = [covers.slice(0, inFirst), covers.slice(inFirst)].filter(
    (column) => column.length > 0,
  );
  return (
    <View style={[StyleSheet.absoluteFill, styles.columns]}>
      {columns.map((column, i) => (
        <View key={i} style={styles.column}>
          {column.map(({ url }, j) => (
            <Image
              key={j}
              source={url}
              style={styles.cover}
              contentFit="cover"
              transition={100}
              recyclingKey={`${id} ${i} ${j}`}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', justifyContent: 'center' },
  columns: { flexDirection: 'row', gap: 1 },
  column: { flex: 1, gap: 1 },
  cover: { flex: 1 },
});
