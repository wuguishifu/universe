import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

/** Marks a Live Photo: the symbol alone on a grid square, with "LIVE" in the viewer's header. */
export function LiveBadge({ label = false }: { label?: boolean }) {
  if (!label) {
    return (
      <View style={styles.pill} pointerEvents="none">
        <SymbolView name="livephoto" size={12} tintColor="#ffffff" />
      </View>
    );
  }
  return (
    <View style={styles.label} pointerEvents="none">
      <SymbolView name="livephoto" size={16} tintColor="#ffffff" />
      <Text style={styles.labelText}>LIVE</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    padding: 3,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  label: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  labelText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 1,
  },
});
