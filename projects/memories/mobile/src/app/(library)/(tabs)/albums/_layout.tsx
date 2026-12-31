import { Stack } from 'expo-router';

/** A link to an album has the list to go back to. */
export const unstable_settings = { anchor: 'index' };

export default function AlbumsLayout() {
  return (
    <Stack>
      <Stack.Screen
        name="index"
        options={{ title: 'Albums', headerLargeTitle: true }}
      />
      <Stack.Screen
        name="[slug]/index"
        options={{ title: '', headerBackTitle: 'Albums' }}
      />
    </Stack>
  );
}
