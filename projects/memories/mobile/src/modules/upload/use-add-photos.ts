import { useState } from 'react';
import { Alert } from 'react-native';

import type { Album } from '@libs/photos-library-contracts';

import { pickFiles } from './pick-files';
import { useUploads } from './uploads';

/** Picks photos and videos from the phone's library, and queues them for the album. */
export function useAddPhotos(album: Album | undefined) {
  const { queue } = useUploads();
  // The picker takes a while to hand over big videos: it copies them first.
  const [adding, setAdding] = useState(false);

  const addPhotos = async () => {
    if (!album) return;
    setAdding(true);
    try {
      const files = await pickFiles();
      if (files.length > 0) {
        queue.add({ id: album.id, title: album.title }, files);
      }
    } catch {
      Alert.alert(
        "Couldn't open those files",
        'Try picking them again. Ones stored in iCloud need a connection.',
      );
    } finally {
      setAdding(false);
    }
  };

  return { adding, addPhotos };
}
