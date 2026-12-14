import * as Burnt from 'burnt';
import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable } from 'react-native';

import { useAlbumItem } from '@libs/photos-library-client';

/** Originals are downloaded here, then handed to Photos and deleted. */
const originalsDirectory = new Directory(Paths.cache, 'originals');

/**
 * Saves the item's original file (not the copy shown) to the phone's photo library. It asks only to
 * add to Photos, never to read it.
 */
export function SaveButton({ itemId }: { itemId: string }) {
  const { data: item } = useAlbumItem(itemId);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!item) return;
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) {
      Alert.alert(
        'Memories can’t add to Photos',
        'Allow it to add photos and videos in Settings.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Settings', onPress: () => void Linking.openSettings() },
        ],
      );
      return;
    }
    setSaving(true);
    // Its own name, so Photos knows what kind of file it is.
    const file = new File(originalsDirectory, item.name.replace(/[/\\]/g, '_'));
    // Which step failed decides the message: retrying helps a download, not a file Photos refused.
    let downloaded = false;
    try {
      originalsDirectory.create({ idempotent: true, intermediates: true });
      await File.downloadFileAsync(item.original.url, file, {
        idempotent: true,
      });
      downloaded = true;
      await MediaLibrary.Asset.create(file.uri);
      Burnt.toast({
        title: 'Saved to Photos',
        preset: 'done',
        haptic: 'success',
      });
    } catch {
      Alert.alert(
        "Couldn't save it",
        downloaded
          ? 'Photos couldn’t add this file.'
          : 'Check your connection and try again.',
      );
    } finally {
      if (file.exists) file.delete();
      setSaving(false);
    }
  };

  if (saving) return <ActivityIndicator color="#ffffff" />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Save to Photos"
      hitSlop={8}
      disabled={!item}
      onPress={() => void save()}
    >
      <SymbolView name="square.and.arrow.down" size={22} tintColor="#ffffff" />
    </Pressable>
  );
}
