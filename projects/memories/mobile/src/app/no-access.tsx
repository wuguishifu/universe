import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useMemoriesAccess } from '../modules/auth/access';
import { useSignOut } from '../modules/auth/use-sign-out';
import { useHideSplash } from '../modules/splash';
import { useColors } from '../modules/theme';
import { Button, Message } from '../modules/ui/ui';

/** Signed in, but without a `memories` grant (admin-web gives them out). */
export default function NoAccessScreen() {
  const colors = useColors();
  const access = useMemoriesAccess();
  const { signOut, pending } = useSignOut();
  const email = 'email' in access ? access.email : null;
  useHideSplash();

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <Message
        title="No access to Memories"
        body={`${email ?? 'This account'} isn't on the list for Memories yet. Ask whoever invited you to add it, or sign in with another account.`}
        action={
          <Button
            title="Sign out"
            pending={pending}
            onPress={() => void signOut()}
          />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
