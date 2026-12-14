import { StyleSheet, View } from 'react-native';

import { useColors } from '../theme';

/** From 0 to 1. */
export function ProgressBar({ value }: { value: number }) {
  const colors = useColors();
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View style={[styles.track, { backgroundColor: colors.border }]}>
      <View
        style={[
          styles.fill,
          { width: `${percent}%`, backgroundColor: colors.text },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 2 },
});
