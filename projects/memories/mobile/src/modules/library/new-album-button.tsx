import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Alert, Pressable } from 'react-native';

import {
  describeAlbumError,
  useCreateAlbum,
} from '@libs/photos-library-client';

import { useColors } from '../theme';

/** Asks for a title, makes the album (the user owns it), and opens it to add photos. */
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

  if (create.isPending) return <ActivityIndicator />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New album"
      hitSlop={8}
      onPress={() =>
        Alert.prompt('New album', 'Give it a title.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Create',
            onPress: (title?: string) => void make(title ?? ''),
          },
        ])
      }
    >
      <SymbolView name="plus" size={22} tintColor={colors.text} />
    </Pressable>
  );
}
