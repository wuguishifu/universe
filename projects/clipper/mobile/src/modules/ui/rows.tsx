import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Children, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColors } from '../theme';

/** Rows on one card, with a line between them, and maybe a title above. */
export function RowGroup({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={styles.group}>
      {title && (
        <Text style={[styles.groupTitle, { color: colors.muted }]}>
          {title}
        </Text>
      )}
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        {Children.toArray(children).map((child, i) => (
          <View
            key={i}
            style={
              i > 0 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
              }
            }
          >
            {child}
          </View>
        ))}
      </View>
    </View>
  );
}

/** A row that does something when it's tapped. */
export function Row({
  label,
  description,
  icon,
  leading,
  trailing,
  destructive = false,
  disabled = false,
  selected,
  onPress,
}: {
  label: string;
  description?: string;
  icon?: SymbolViewProps['name'];
  /** In place of `icon`. */
  leading?: ReactNode;
  trailing?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  /** For one of several to choose from: checked, or not. */
  selected?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  const color = destructive ? colors.danger : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        (pressed || disabled) && styles.faded,
      ]}
    >
      {leading ??
        (icon && <SymbolView name={icon} size={20} tintColor={color} />)}
      <RowText label={label} description={description} color={color} />
      {trailing}
      {selected && (
        <SymbolView name="checkmark" size={16} tintColor={colors.text} />
      )}
    </Pressable>
  );
}

/** A row with a control of its own, like a switch. */
export function ControlRow({
  label,
  description,
  disabled = false,
  children,
}: {
  label: string;
  description?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={[styles.row, disabled && styles.faded]}>
      <RowText label={label} description={description} color={colors.text} />
      {children}
    </View>
  );
}

function RowText({
  label,
  description,
  color,
}: {
  label: string;
  description?: string;
  color: string;
}) {
  const colors = useColors();
  return (
    <View style={styles.rowText}>
      <Text style={[styles.label, { color }]}>{label}</Text>
      {description && (
        <Text style={[styles.description, { color: colors.muted }]}>
          {description}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  groupTitle: { fontSize: 14, fontWeight: '600', paddingHorizontal: 16 },
  card: { borderRadius: 14, overflow: 'hidden' },
  row: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowText: { flex: 1, gap: 3 },
  label: { fontSize: 17 },
  description: { fontSize: 14, lineHeight: 19 },
  faded: { opacity: 0.5 },
});
