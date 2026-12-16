import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text } from 'react-native';

import type { ItemSelection } from '@libs/photos-library-client';

import { useColors } from '../theme';

/** Starts selecting items in the album's grid, as holding one down does. */
export function SelectButton({ selection }: { selection: ItemSelection }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Select items"
      hitSlop={8}
      onPress={() => selection.start()}
    >
      <SymbolView name="checkmark.circle" size={22} tintColor={colors.text} />
    </Pressable>
  );
}

/** Stops selecting. */
export function CancelSelectionButton({
  selection,
}: {
  selection: ItemSelection;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      onPress={selection.end}
      style={styles.cancel}
    >
      <Text style={[styles.cancelText, { color: colors.text }]}>Cancel</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cancel: { paddingHorizontal: 8 },
  cancelText: { fontSize: 17, fontWeight: '600' },
});
