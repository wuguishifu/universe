import { Stack } from 'expo-router';

import { MemoriesLibrary } from '../../modules/library/memories-library';
import { VIEWER_BACKGROUND } from '../../modules/theme';

export default function LibraryLayout() {
  return (
    <MemoriesLibrary>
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
            contentStyle: { backgroundColor: VIEWER_BACKGROUND },
          }}
        />
      </Stack>
    </MemoriesLibrary>
  );
}
