import { type Href, useRouter } from 'expo-router';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColors } from '../theme';

/** A row over the albums that opens a list of something else, as Photos has. */
export function ShortcutRow({
  href,
  icon,
  title,
  count,
}: {
  href: Href;
  icon: SFSymbol;
  title: string;
  /** How much is in it, once that's known. */
  count: number | undefined;
}) {
  const colors = useColors();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.navigate(href)}
      accessibilityLabel={
        count === undefined ? title : `${title}, ${count.toLocaleString()}`
      }
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.5 : 1 }]}
    >
      <View style={styles.icon}>
        <SymbolView name={icon} size={22} tintColor={colors.text} />
      </View>
      <View style={[styles.rest, { borderColor: colors.border }]}>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.count, { color: colors.muted }]}>
          {count?.toLocaleString()}
        </Text>
        <SymbolView
          name="chevron.right"
          size={13}
          weight="semibold"
          tintColor={colors.muted}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 28, alignItems: 'center' },
  rest: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { flex: 1, fontSize: 17 },
  count: { fontSize: 17, fontVariant: ['tabular-nums'] },
});
