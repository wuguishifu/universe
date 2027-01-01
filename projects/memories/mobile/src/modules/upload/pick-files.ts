import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import type { PickedFile } from './native-uploads';

/**
 * Photos and videos from the photo library, as they are (a HEIC stays a HEIC, a video isn't
 * re-encoded, a Live Photo has its video, unless Live was turned off in the picker), copied into the app's cache to upload. The system picker
 * needs no permission. Empty when the user cancels.
 */
export async function pickFiles(): Promise<PickedFile[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos', 'livePhotos'],
    allowsMultipleSelection: true,
    selectionLimit: 0,
    // Together these make the picker copy the original file rather than re-encode it.
    quality: 1,
    allowsEditing: false,
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
    // With "Optimize iPhone Storage" on, most originals are only in iCloud.
    shouldDownloadFromNetwork: true,
    exif: false,
    base64: false,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({
    ...pickedFile(asset),
    ...(asset.pairedVideoAsset
      ? { motion: pickedFile(asset.pairedVideoAsset) }
      : {}),
  }));
}

function pickedFile(asset: ImagePicker.ImagePickerAsset): PickedFile {
  return {
    uri: asset.uri,
    name: asset.fileName ?? asset.uri.split('/').pop() ?? 'file',
    size: asset.fileSize ?? new File(asset.uri).size ?? 0,
  };
}
