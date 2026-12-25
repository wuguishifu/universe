import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useSignOut } from '../../modules/auth/use-sign-out';
import { Avatar } from '../../modules/profile/avatar';
import { useEditDisplayName, useViewer } from '../../modules/profile/viewer';
import { useColors } from '../../modules/theme';
import { Row, RowGroup } from '../../modules/ui/rows';

/** Who's signed in, their display name (tap to change it), their settings, and signing out. */
export default function ProfileScreen() {
  const colors = useColors();
  const router = useRouter();
  const viewer = useViewer();
  const displayName = viewer?.displayName ?? null;
  const editDisplayName = useEditDisplayName(displayName);
  const { signOut, pending } = useSignOut();

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
    >
      <View style={styles.header}>
        <Avatar size={96} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            displayName
              ? `Display name, ${displayName}. Edit`
              : 'Add a display name'
          }
          hitSlop={8}
          disabled={!viewer}
          onPress={editDisplayName}
          style={({ pressed }) => [styles.name, pressed && styles.pressed]}
        >
          <Text
            style={[
              styles.nameText,
              { color: displayName ? colors.text : colors.muted },
            ]}
          >
            {/* Blank until it's known, so it doesn't flash as missing. */}
            {viewer ? (displayName ?? 'Add a display name') : ' '}
          </Text>
          {viewer && (
            <SymbolView name="pencil" size={18} tintColor={colors.muted} />
          )}
        </Pressable>
        <Text style={[styles.email, { color: colors.muted }]}>
          {viewer?.email ?? ' '}
        </Text>
      </View>

      <RowGroup>
        <Row
          label="Settings"
          icon="gearshape"
          trailing={
            <SymbolView
              name="chevron.right"
              size={14}
              tintColor={colors.muted}
            />
          }
          onPress={() => router.push('/settings')}
        />
      </RowGroup>
      <RowGroup>
        <Row
          label="Log out"
          icon="rectangle.portrait.and.arrow.right"
          destructive
          disabled={pending}
          onPress={() => void signOut()}
        />
      </RowGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 20 },
  header: { alignItems: 'center', gap: 6, paddingVertical: 16 },
  name: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  nameText: { fontSize: 24, fontWeight: '700', flexShrink: 1 },
  pressed: { opacity: 0.6 },
  email: { fontSize: 15 },
});
