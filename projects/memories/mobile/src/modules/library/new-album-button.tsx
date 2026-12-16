import { Stack, useRouter } from 'expo-router';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import {
  describeAlbumError,
  useCreateAlbum,
} from '@libs/photos-library-client';

import { useColors } from '../theme';

/**
 * Asks for a title, makes the album (the user owns it), and opens it to add photos. An item of the
 * screen's bottom `Stack.Toolbar`.
 */
export function NewAlbumButton() {
  const colors = useColors();
  const router = useRouter();
  const create = useCreateAlbum();

  const make = async (input: string) => {
    const title = input.trim();
    // The service refuses it too, but this saves the trip.
    if (!title) {
      Alert.alert("Couldn't make the album", 'Give it a title.');
      return;
    }
    try {
      const album = await create.mutateAsync({ title });
      router.push({ pathname: '/albums/[slug]', params: { slug: album.slug } });
    } catch (error) {
      Alert.alert("Couldn't make the album", describeAlbumError(error));
    }
  };

  if (create.isPending) {
    return (
      <Stack.Toolbar.View>
        <View style={styles.pending}>
          <ActivityIndicator />
        </View>
      </Stack.Toolbar.View>
    );
  }
  return (
    <Stack.Toolbar.Button
      icon="plus"
      accessibilityLabel="New album"
      tintColor={colors.text}
      onPress={() =>
        Alert.prompt('New album', 'Give it a title.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Create',
            onPress: (title?: string) => void make(title ?? ''),
          },
        ])
      }
    />
  );
}

const styles = StyleSheet.create({
  // As big as the button it stands in for, so the search bar keeps its width.
  pending: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
