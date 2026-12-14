import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable } from 'react-native';

import type { Album } from '@libs/photos-library-contracts';

import { useColors } from '../theme';

import { pickFiles } from './pick-files';
import { useUploads } from './uploads';

/** Picks photos and videos from the library, and queues them for the album. */
export function UploadButton({ album }: { album: Album }) {
  const colors = useColors();
  const { queue } = useUploads();
  // The picker takes a while to hand over big videos: it copies them first.
  const [picking, setPicking] = useState(false);

  const onPress = async () => {
    setPicking(true);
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
      setPicking(false);
    }
  };

  if (picking) return <ActivityIndicator />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Upload photos and videos"
      hitSlop={8}
      onPress={() => void onPress()}
    >
      <SymbolView name="plus" size={22} tintColor={colors.text} />
    </Pressable>
  );
}
