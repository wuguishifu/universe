import exifr from 'exifr';

export type PhotoMetadata = {
  /** "YYYY:MM:DD HH:MM:SS", local time. */
  exifDateTime?: string;
  /** e.g. "-07:00". */
  exifOffset?: string;
  /** EXIF orientation, 1-8. */
  orientation?: number;
  width?: number;
  height?: number;
  /**
   * Apple's MakerNote ContentIdentifier: a Live Photo's still has the same one as its video (see
   * `readMovieInfo`).
   */
  contentIdentifier?: string;
};

const PICK = [
  'DateTimeOriginal',
  'CreateDate',
  'OffsetTimeOriginal',
  'OffsetTime',
  'Orientation',
  'ExifImageWidth',
  'ExifImageHeight',
  'ImageWidth',
  'ImageHeight',
  'MakerNote',
];

/**
 * A photo's EXIF capture time, orientation, size and Live Photo ID. `source` is the file's bytes, or a URL that
 * exifr reads in ranged chunks (so a HEIC's EXIF is found wherever it is, without downloading the
 * photo). Undefined fields weren't there.
 */
export async function readPhotoMetadata(
  source: string | Uint8Array,
): Promise<PhotoMetadata> {
  const tags: Record<string, unknown> | undefined = await exifr.parse(source, {
    pick: PICK,
    // Raw values: dates as EXIF strings (exifr would read them in the machine's time zone) and
    // orientation as its number.
    reviveValues: false,
    translateValues: false,
    // Unparsed: exifr gives its bytes (as `makerNote`), and Apple's is read below.
    makerNote: true,
  });
  if (!tags) return {};
  const text = (name: string) => {
    const value = tags[name];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const number = (name: string) => {
    const value = tags[name];
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : undefined;
  };
  return dropUndefined({
    exifDateTime: text('DateTimeOriginal') ?? text('CreateDate'),
    exifOffset: text('OffsetTimeOriginal') ?? text('OffsetTime'),
    orientation: number('Orientation'),
    width: number('ExifImageWidth') ?? number('ImageWidth'),
    height: number('ExifImageHeight') ?? number('ImageHeight'),
    contentIdentifier:
      tags.makerNote instanceof Uint8Array
        ? appleContentIdentifier(tags.makerNote)
        : undefined,
  });
}

const APPLE_MAKER_NOTE = 'Apple iOS\0';
/** Apple's MakerNote tag for the ID a Live Photo's still and video share. */
const CONTENT_IDENTIFIER_TAG = 0x0011;
/** EXIF's ASCII type. */
const ASCII = 2;

/**
 * The ContentIdentifier in Apple's MakerNote: "Apple iOS\0", a version (2 bytes), a byte order
 * ("MM" or "II"), then an IFD whose offsets count from the MakerNote's start.
 */
export function appleContentIdentifier(
  makerNote: Uint8Array,
): string | undefined {
  if (makerNote.length < 16) return undefined;
  const header = String.fromCharCode(...makerNote.subarray(0, 10));
  if (header !== APPLE_MAKER_NOTE) return undefined;
  const order = String.fromCharCode(makerNote[12] ?? 0, makerNote[13] ?? 0);
  if (order !== 'MM' && order !== 'II') return undefined;
  const little = order === 'II';
  const view = new DataView(
    makerNote.buffer,
    makerNote.byteOffset,
    makerNote.byteLength,
  );
  const count = view.getUint16(14, little);
  for (let i = 0; i < count; i++) {
    const entry = 16 + 12 * i;
    if (entry + 12 > makerNote.length) return undefined;
    if (view.getUint16(entry, little) !== CONTENT_IDENTIFIER_TAG) continue;
    if (view.getUint16(entry + 2, little) !== ASCII) return undefined;
    const length = view.getUint32(entry + 4, little);
    const start = length > 4 ? view.getUint32(entry + 8, little) : entry + 8;
    if (start + length > makerNote.length) return undefined;
    const value = String.fromCharCode(
      ...makerNote.subarray(start, start + length),
    )
      .replace(/\0+$/, '')
      .trim();
    return value || undefined;
  }
  return undefined;
}

function dropUndefined<T extends object>(value: T): T {
  const copy = { ...value };
  for (const key in copy) {
    if (copy[key] === undefined) delete copy[key];
  }
  return copy;
}
