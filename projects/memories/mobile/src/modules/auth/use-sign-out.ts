import { useAuthActions } from '@convex-dev/auth/react';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

/**
 * Signs out, saying so if it fails (it needs Convex, so a dropped connection can fail it). Once it
 * works, the root layout moves to sign-in by itself.
 */
export function useSignOut() {
  const { signOut } = useAuthActions();
  const [pending, setPending] = useState(false);
  const run = useCallback(async () => {
    setPending(true);
    try {
      await signOut();
    } catch {
      Alert.alert("Couldn't sign out", 'Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }, [signOut]);
  return { signOut: run, pending };
}
