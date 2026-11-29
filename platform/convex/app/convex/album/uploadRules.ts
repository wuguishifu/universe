// No imports, so its spec can run this file on Node's type stripping.

/**
 * What the album takes from browsers, by lowercase extension: the same files the import scan
 * indexes (janktm-service's media/album-objects.ts), with the content type the upload is stored as.
 * The browser's own `File.type` isn't used: it's often empty for HEIC.
 */
const UPLOAD_FORMATS: Record<
  string,
  { kind: 'photo' | 'video'; contentType: string }
> = {
  '.jpg': { kind: 'photo', contentType: 'image/jpeg' },
  '.jpeg': { kind: 'photo', contentType: 'image/jpeg' },
  '.heic': { kind: 'photo', contentType: 'image/heic' },
  '.heif': { kind: 'photo', contentType: 'image/heif' },
  '.png': { kind: 'photo', contentType: 'image/png' },
  '.gif': { kind: 'photo', contentType: 'image/gif' },
  '.mov': { kind: 'video', contentType: 'video/quicktime' },
  '.mp4': { kind: 'video', contentType: 'video/mp4' },
};

export function uploadFormat(
  fileName: string,
): { kind: 'photo' | 'video'; contentType: string } | undefined {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return undefined;
  return UPLOAD_FORMATS[fileName.slice(dot).toLowerCase()];
}

/** Longest file name kept, in UTF-16 code units; longer ones lose the end of their base name. */
const MAX_FILE_NAME = 200;

/**
 * A browser's file name, made safe to use as the last segment of an S3 key and to show: no path,
 * no control characters, and no leading dots (the scan skips hidden segments, and so would
 * anything else listing the bucket). Null if nothing's left.
 */
export function cleanFileName(name: string): string | null {
  const base = name.slice(
    Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1,
  );
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^\.+/, '');
  if (cleaned === '') return null;
  if (cleaned.length <= MAX_FILE_NAME) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension =
    dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return (
    cleaned.slice(0, MAX_FILE_NAME - extension.length).trimEnd() + extension
  );
}

/** Largest file taken. 1024 parts of `PART_BYTES`. */
export const MAX_UPLOAD_BYTES = 16 * 1024 ** 3;

/**
 * Files up to this size go up in one PUT; bigger ones in parts. A PUT has to finish within
 * Traefik's read timeout on the public entrypoint (10 minutes), so this is ~7 minutes at 640 kbps.
 */
export const MULTIPART_THRESHOLD_BYTES = 32 * 1024 ** 2;

/** Every part but the last (S3 wants at least 5 MiB). ~3.5 minutes each at 640 kbps. */
export const PART_BYTES = 16 * 1024 ** 2;

/** How many parts a multipart upload of `sizeBytes` has, or null for a single PUT. */
export function partCountFor(sizeBytes: number): number | null {
  if (sizeBytes <= MULTIPART_THRESHOLD_BYTES) return null;
  return Math.ceil(sizeBytes / PART_BYTES);
}

/** The size of part `partNumber` (1-based) of a file of `sizeBytes`, which its URL is signed for. */
export function partBytes(sizeBytes: number, partNumber: number): number {
  const start = (partNumber - 1) * PART_BYTES;
  return Math.min(PART_BYTES, sizeBytes - start);
}
