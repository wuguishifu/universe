import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';

import { useColors } from '../theme';

export function Button({
  title,
  onPress,
  variant = 'filled',
  pending = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  /** `plain` is a text button, for links and secondary actions. */
  variant?: 'filled' | 'plain';
  pending?: boolean;
  disabled?: boolean;
}) {
  const colors = useColors();
  const filled = variant === 'filled';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || pending}
      style={({ pressed }) => [
        styles.button,
        filled && { backgroundColor: colors.primary },
        { opacity: pressed || disabled ? 0.6 : 1 },
      ]}
    >
      {pending && (
        <ActivityIndicator color={filled ? colors.onPrimary : colors.text} />
      )}
      <Text
        style={[
          styles.buttonText,
          { color: filled ? colors.onPrimary : colors.text },
          !filled && styles.plainText,
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function TextField({
  label,
  ...input
}: { label: string } & TextInputProps) {
  const colors = useColors();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
        {...input}
      />
    </View>
  );
}

/** A whole screen's message: nothing here yet, or something went wrong. */
export function Message({
  title,
  body,
  action,
  onDark = false,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  /** On a background that's dark in either scheme (the viewer's). */
  onDark?: boolean;
}) {
  const colors = useColors();
  const text = onDark ? '#ffffff' : colors.text;
  const muted = onDark ? '#a3a3a3' : colors.muted;
  return (
    <View style={styles.message}>
      <Text style={[styles.messageTitle, { color: text }]}>{title}</Text>
      {body && (
        <Text style={[styles.messageBody, { color: muted }]}>{body}</Text>
      )}
      {action}
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.message}>
      <ActivityIndicator />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  buttonText: { fontSize: 17, fontWeight: '600' },
  plainText: { fontSize: 15, fontWeight: '500' },
  field: { gap: 6 },
  label: { fontSize: 15, fontWeight: '500' },
  input: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    fontSize: 17,
  },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  messageTitle: { fontSize: 20, fontWeight: '600', textAlign: 'center' },
  messageBody: { fontSize: 15, textAlign: 'center', lineHeight: 21 },
});
