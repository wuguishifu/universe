import { StyleSheet, Text, View } from 'react-native';

import { useColors } from '../theme';

import { initialOf, useViewer } from './viewer';

/** The signed-in user's picture: their initial in a circle. */
export function Avatar({ size }: { size: number }) {
  const colors = useColors();
  const viewer = useViewer();
  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: colors.primary,
        },
      ]}
    >
      <Text
        allowFontScaling={false}
        style={[
          styles.initial,
          { fontSize: size * 0.45, color: colors.onPrimary },
        ]}
      >
        {initialOf(viewer)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  initial: { fontWeight: '600' },
});
