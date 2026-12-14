import { readMovieInfo, type ReadRange } from './movie-info';
import { readPhotoMetadata } from './photo-metadata';

/**
 * Read from a still's start for its EXIF. iPhone JPEGs and HEICs have it in their first 32 KB; this
 * leaves room.
 */
const STILL_HEAD_BYTES = 256 * 1024;

/**
 * The Live Photo ID Apple gave a file: a still's (JPEG or HEIC) from its MakerNote, a MOV's from its
 * QuickTime metadata. A Live Photo's still and video have the same one. Undefined for anything
 * else, or a file that can't be read: it only pairs files that say they belong together.
 */
export async function readContentIdentifier(
  file: { name: string; size: number },
  read: ReadRange,
): Promise<string | undefined> {
  const extension = file.name
    .slice(file.name.lastIndexOf('.') + 1)
    .toLowerCase();
  try {
    if (extension === 'mov') {
      return (await readMovieInfo(file.size, read)).contentIdentifier;
    }
    if (['heic', 'heif', 'jpg', 'jpeg'].includes(extension)) {
      const head = await read(0, Math.min(STILL_HEAD_BYTES, file.size) - 1);
      return (await readPhotoMetadata(head)).contentIdentifier;
    }
  } catch {
    // Unreadable: not a pair.
  }
  return undefined;
}
