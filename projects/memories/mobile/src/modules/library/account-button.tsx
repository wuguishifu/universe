import { useAuthActions } from '@convex-dev/auth/react';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, Pressable } from 'react-native';

import { useMemoriesAccess } from '../auth/access';
import { useColors } from '../theme';

/** Who's signed in, and signing out. */
export function AccountButton() {
  const colors = useColors();
  const access = useMemoriesAccess();
  const { signOut } = useAuthActions();
  const email = 'email' in access ? access.email : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Account"
      hitSlop={8}
      onPress={() =>
        ActionSheetIOS.showActionSheetWithOptions(
          {
            title: email ? `Signed in as ${email}` : undefined,
            options: ['Sign out', 'Cancel'],
            destructiveButtonIndex: 0,
            cancelButtonIndex: 1,
          },
          (index) => {
            if (index === 0) void signOut();
          },
        )
      }
    >
      <SymbolView name="person.crop.circle" size={26} tintColor={colors.text} />
    </Pressable>
  );
}
