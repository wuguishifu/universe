import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useColors } from '../theme';

import { Pulse, TextSkeleton } from './grid-skeleton';

/** The line over a grid: how much is in it, and from when. */
export function GridMeta({
  sample = '',
  children,
}: {
  /** About as wide as the line will be, to stand in for it until there is one. */
  sample?: string;
  children?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={styles.meta}>
      {children ? (
        <Text style={[styles.text, { color: colors.muted }]}>{children}</Text>
      ) : (
        <Pulse>
          <TextSkeleton sample={sample} />
        </Pulse>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  meta: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { textAlign: 'center', lineHeight: 20 },
});
