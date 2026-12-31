import { Alert } from 'react-native';

import {
  describeAlbumError,
  useCreateAlbum,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

/** Asks for a title and makes the album (the user owns it), then hands it over. */
export function useNewAlbum(onMade: (album: Album) => void) {
  const create = useCreateAlbum();

  const make = async (input: string) => {
    const title = input.trim();
    // The service refuses it too, but this saves the trip.
    if (!title) {
      Alert.alert("Couldn't make the album", 'Give it a title.');
      return;
    }
    let album: Album;
    try {
      album = await create.mutateAsync({ title });
    } catch (error) {
      Alert.alert("Couldn't make the album", describeAlbumError(error));
      return;
    }
    onMade(album);
  };

  return {
    making: create.isPending,
    askForTitle: () =>
      Alert.prompt('New album', 'Give it a title.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Create',
          onPress: (title?: string) => void make(title ?? ''),
        },
      ]),
  };
}
