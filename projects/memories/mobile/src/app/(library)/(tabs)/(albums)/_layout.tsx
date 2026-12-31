import { Stack } from 'expo-router';

/** A link to an album, say, has the list of them to go back to. */
export const unstable_settings = { anchor: 'albums/index' };

export default function AlbumsLayout() {
  return (
    <Stack>
      <Stack.Screen
        name="albums/index"
        options={{ title: 'Albums', headerLargeTitle: true }}
      />
      <Stack.Screen
        name="albums/[slug]/index"
        options={{ title: '', headerBackTitle: 'Albums' }}
      />
      <Stack.Screen name="favorites" options={{ title: 'Favorites' }} />
      <Stack.Screen
        name="collections/index"
        options={{
          title: 'Collections',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="collections/[collectionId]/index"
        options={{ title: '' }}
      />
    </Stack>
  );
}
