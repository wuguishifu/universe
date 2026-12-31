import { Stack } from 'expo-router';
import type { ComponentProps } from 'react';

import { MemoriesLibrary } from '../../modules/library/memories-library';
import { ZoomTransitionProvider } from '../../modules/library/zoom-transition';
import { useHideSplash } from '../../modules/splash';
import { UploadTray } from '../../modules/upload/upload-tray';
import { UploadsProvider } from '../../modules/upload/uploads';

type Options = ComponentProps<typeof Stack.Screen>['options'];

/** A link to a photo or a sheet has the tabs under it. */
export const unstable_settings = { anchor: '(tabs)' };

/**
 * The viewer opens and closes itself over the grid, and draws its own header: the stack only shows it
 * and takes it away, at once.
 */
const VIEWER: Options = {
  presentation: 'transparentModal',
  animation: 'none',
  headerShown: false,
  gestureEnabled: false,
  contentStyle: { backgroundColor: 'transparent' },
};

const SHEET = {
  presentation: 'formSheet',
  headerShown: false,
  sheetAllowedDetents: [0.6, 1],
  sheetGrabberVisible: true,
} satisfies Options;

/** The tabs, and what covers them, tab bar and all: the viewer and the sheets. */
export default function LibraryLayout() {
  useHideSplash();
  return (
    <MemoriesLibrary>
      <UploadsProvider>
        <ZoomTransitionProvider>
          <Stack>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="library/[itemId]" options={VIEWER} />
            <Stack.Screen name="library/add" options={SHEET} />
            <Stack.Screen name="favorites/[itemId]" options={VIEWER} />
            <Stack.Screen name="albums/[slug]/[itemId]" options={VIEWER} />
            <Stack.Screen
              name="collections/[collectionId]/[itemId]"
              options={VIEWER}
            />
            <Stack.Screen name="albums/[slug]/members" options={SHEET} />
            <Stack.Screen name="albums/[slug]/move" options={SHEET} />
            <Stack.Screen
              name="uploads"
              options={{ ...SHEET, sheetAllowedDetents: [0.5, 1] }}
            />
          </Stack>
          <UploadTray />
        </ZoomTransitionProvider>
      </UploadsProvider>
    </MemoriesLibrary>
  );
}
