import { Stack } from 'expo-router';

import { MemoriesLibrary } from '../../modules/library/memories-library';
import { ZoomTransitionProvider } from '../../modules/library/zoom-transition';
import { useHideSplash } from '../../modules/splash';
import { UploadTray } from '../../modules/upload/upload-tray';
import { UploadsProvider } from '../../modules/upload/uploads';

export default function LibraryLayout() {
  useHideSplash();
  return (
    <MemoriesLibrary>
      <UploadsProvider>
        <ZoomTransitionProvider>
          <Stack>
            <Stack.Screen
              name="index"
              options={{ title: 'Albums', headerLargeTitle: true }}
            />
            <Stack.Screen
              name="albums/[slug]/index"
              options={{ title: '', headerBackTitle: 'Albums' }}
            />
            <Stack.Screen
              name="albums/[slug]/[itemId]"
              // The viewer opens and closes itself over the album, and draws its own header: the
              // stack only shows it and takes it away, at once.
              options={{
                presentation: 'transparentModal',
                animation: 'none',
                headerShown: false,
                gestureEnabled: false,
                contentStyle: { backgroundColor: 'transparent' },
              }}
            />
            <Stack.Screen
              name="albums/[slug]/members"
              options={{
                presentation: 'formSheet',
                headerShown: false,
                sheetAllowedDetents: [0.6, 1],
                sheetGrabberVisible: true,
              }}
            />
            <Stack.Screen
              name="albums/[slug]/move"
              options={{
                presentation: 'formSheet',
                headerShown: false,
                sheetAllowedDetents: [0.6, 1],
                sheetGrabberVisible: true,
              }}
            />
            <Stack.Screen
              name="uploads"
              options={{
                presentation: 'formSheet',
                headerShown: false,
                sheetAllowedDetents: [0.5, 1],
                sheetGrabberVisible: true,
              }}
            />
          </Stack>
          <UploadTray />
        </ZoomTransitionProvider>
      </UploadsProvider>
    </MemoriesLibrary>
  );
}
