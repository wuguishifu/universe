import { Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';

import { useMemoriesAccess } from '../modules/auth/access';
import { ConvexAuth } from '../modules/auth/convex-auth';
import { useHideSplash } from '../modules/splash';
import { useColors, useNavigationTheme } from '../modules/theme';

export default function RootLayout() {
  return (
    <ConvexAuth>
      <Root />
    </ConvexAuth>
  );
}

/**
 * Signed out, someone can only sign in; signed in without a `memories` grant, they're told so; with
 * one, they get the library. The guards move them between these as that changes (signing out
 * included).
 */
function Root() {
  const access = useMemoriesAccess();
  const colors = useColors();
  const theme = useNavigationTheme();

  // The sign-in screen is the one under the splash already. Signed in, the screen they land on
  // hides it once it's drawn, so sign-in doesn't show while the route changes.
  useHideSplash(access.status === 'signedOut');

  // The root view shows through before the first render and wherever a screen doesn't cover it.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.background);
  }, [colors.background]);

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerShown: false,
        }}
      >
        <Stack.Protected guard={access.status === 'ok'}>
          <Stack.Screen name="(library)" />
        </Stack.Protected>
        <Stack.Protected guard={access.status === 'noAccess'}>
          <Stack.Screen name="no-access" />
        </Stack.Protected>
        <Stack.Protected
          guard={access.status === 'signedOut' || access.status === 'loading'}
        >
          <Stack.Screen
            name="sign-in"
            // It replaces the library on signing out: going back to it, so it pops in from behind
            // rather than pushing on top. Signing in still pushes the library.
            options={{ animationTypeForReplace: 'pop' }}
          />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}
