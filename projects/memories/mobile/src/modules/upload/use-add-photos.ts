import { useState } from 'react';
import { Alert } from 'react-native';

import type { UploadDestination } from '@libs/photos-library-client';

import { pickFiles } from './pick-files';
import { useUploads } from './uploads';

/**
 * Picks photos and videos from the phone's library, and queues them for the album, or with null, for
 * only the user's own library.
 */
export function useAddPhotos(to: UploadDestination | undefined) {
  const { queue } = useUploads();
  // The picker takes a while to hand over big videos: it copies them first.
  const [adding, setAdding] = useState(false);

  const addPhotos = async () => {
    if (to === undefined) return;
    setAdding(true);
    try {
      const files = await pickFiles();
      if (files.length > 0) queue.add(to, files);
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
