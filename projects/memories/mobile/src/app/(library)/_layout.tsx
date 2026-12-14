import { Stack } from 'expo-router';

import { MemoriesLibrary } from '../../modules/library/memories-library';
import { UploadTray } from '../../modules/upload/upload-tray';
import { UploadsProvider } from '../../modules/upload/uploads';

export default function LibraryLayout() {
  return (
    <MemoriesLibrary>
      <UploadsProvider>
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
            options={{
              title: '',
              headerTransparent: true,
              headerTintColor: '#ffffff',
              headerBackButtonDisplayMode: 'minimal',
              // The viewer paints its own black, and drops it as it closes.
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
      </UploadsProvider>
    </MemoriesLibrary>
  );
}
