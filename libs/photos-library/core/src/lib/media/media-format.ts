// No imports, so the spec can run this file on Node's type stripping.

export type MediaFormat =
  'jpeg' | 'heic' | 'png' | 'gif' | 'bmp' | 'mov' | 'mp4';

/** What the album shows, by lowercase extension. uploads/upload-rules.ts takes the same ones. */
const FORMATS: Record<string, MediaFormat> = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.heic': 'heic',
  '.heif': 'heic',
  '.png': 'png',
  '.gif': 'gif',
  '.bmp': 'bmp',
  '.mov': 'mov',
  '.mp4': 'mp4',
};

export function mediaFormat(key: string): MediaFormat | undefined {
  const dot = key.lastIndexOf('.');
  if (dot < key.lastIndexOf('/') + 1) return undefined;
  return FORMATS[key.slice(dot).toLowerCase()];
}
