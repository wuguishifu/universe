import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { ConvexReactClient } from 'convex/react';
import * as SecureStore from 'expo-secure-store';
import type { ReactNode } from 'react';

import { env } from '../env';

const convex = new ConvexReactClient(env.convexUrl, {
  // It warns about unsaved changes before a page unloads, which an app doesn't do.
  unsavedChangesWarning: false,
});

/** Convex Auth keeps the session's tokens here: the keychain, not plain storage. */
const secureStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

/** Convex with Convex Auth: the same accounts and `memories` grant as memories-web. */
export function ConvexAuth({ children }: { children: ReactNode }) {
  return (
    <ConvexAuthProvider client={convex} storage={secureStorage}>
      {children}
    </ConvexAuthProvider>
  );
}
