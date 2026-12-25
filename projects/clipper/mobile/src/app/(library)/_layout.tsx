import { Stack } from 'expo-router';

import { LibraryViewProvider } from '../../modules/library/library-view';
import { ClipperService } from '../../modules/service/clipper-service';
import { useHideSplash } from '../../modules/splash';

export default function LibraryLayout() {
  useHideSplash();
  return (
    <ClipperService>
      <LibraryViewProvider>
        <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
          <Stack.Screen name="index" options={{ title: 'Clips' }} />
          <Stack.Screen
            name="filters"
            options={{
              title: 'Filters',
              presentation: 'formSheet',
              headerShown: false,
              sheetAllowedDetents: [0.6, 1],
              sheetGrabberVisible: true,
            }}
          />
          <Stack.Screen name="clips/[cutId]" options={{ title: '' }} />
          <Stack.Screen name="profile" options={{ title: 'Profile' }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        </Stack>
      </LibraryViewProvider>
    </ClipperService>
  );
}
