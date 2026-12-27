import { type MovieInfo, mvhdOffset, readMovieInfo } from './movie-info';
import { readPhotoMetadata } from './photo-metadata';

/** Earlier than this is an unset clock (or a zeroed field), not a real date. */
const EARLIEST = Date.UTC(1990, 0, 1);

/**
 * A JPEG, PNG, MOV or MP4 with when it was taken (`takenAt`, in ms) added to its own metadata, for a
 * file that has no date in it, or only an unset clock's (before 1990). Undefined if there's nothing to
 * add: it has a date already, or it's a
 * kind of file this can't add one to. It's told by its bytes, since its name may be wrong.
 *
 * Only metadata changes. The picture or video, and any metadata it has, are copied as they are.
 * `timeZone` is the local time that EXIF dates are written in, with its offset.
 *
 * @throws if the file's metadata can't be read.
 */
export async function addCaptureDate(
  file: Uint8Array,
  takenAt: number,
  timeZone: string,
): Promise<Uint8Array | undefined> {
  const insert = startsWith(file, JPEG_START)
    ? addToJpeg
    : startsWith(file, PNG_SIGNATURE)
      ? addToPng
      : undefined;
  if (insert) {
    const { exifDateTime } = await readPhotoMetadata(file);
    if (exifDateTime && isRealExifDate(exifDateTime)) return undefined;
    return insert(file, exifDate(takenAt, timeZone));
  }
  // Not told by its first box: old MOVs don't start with `ftyp`, and HEICs, which aren't movies, do.
  const at = mvhdOffset(file);
  if (at === undefined) return undefined;
  const info = await readMovieInfo(file.length, (start, end) =>
    Promise.resolve(file.subarray(start, end + 1)),
  );
  return hasMovieDate(info) ? undefined : addToMovie(file, at, takenAt);
}

function isRealExifDate(value: string): boolean {
  const [, year, month, day] =
    /^(\d{4})[:-](\d{2})[:-](\d{2})/.exec(value) ?? [];
  if (!year || !month || !day) return false;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  // A month 13 would roll over into the next year.
  const exists =
    date.getUTCMonth() === +month - 1 && date.getUTCDate() === +day;
  return exists && date.getTime() >= EARLIEST;
}

function hasMovieDate({ appleCreationDate, creationTime }: MovieInfo): boolean {
  return (
    appleCreationDate !== undefined ||
    (creationTime !== undefined && creationTime >= EARLIEST)
  );
}

// MARK: EXIF

type ExifDate = {
  /** "YYYY:MM:DD HH:MM:SS", local time. */
  dateTime: string;
  /** e.g. "-07:00". */
  offset: string;
};

/** `at` as EXIF has it: local time in `timeZone`, and that zone's offset then. */
export function exifDate(at: number, timeZone: string): ExifDate {
  const parts = new Map(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? '';
  const local = Date.UTC(
    +part('year'),
    +part('month') - 1,
    +part('day'),
    +part('hour'),
    +part('minute'),
    +part('second'),
  );
  const minutes = Math.round((local - Math.floor(at / 1000) * 1000) / 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  const size = Math.abs(minutes);
  return {
    dateTime: `${part('year')}:${part('month')}:${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`,
    offset: `${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`,
  };
}

const EXIF_IFD_POINTER = 0x8769;
const DATE_TIME_ORIGINAL = 0x9003;
const OFFSET_TIME_ORIGINAL = 0x9011;
const TYPE_ASCII = 2;
const TYPE_LONG = 4;
const ENTRY_BYTES = 12;

/** An empty TIFF: big-endian, with a first directory of no entries. */
const EMPTY_TIFF = Uint8Array.of(
  0x4d,
  0x4d,
  0,
  42,
  0,
  0,
  0,
  8,
  0,
  0,
  0,
  0,
  0,
  0,
);

/**
 * EXIF data (a TIFF) with the date added, or undefined if `tiff` isn't one. Everything in a TIFF is
 * found by its offset from the start, so what's there stays where it is: the date goes at the end,
 * with a new copy of the directory that lists it, and only the pointer to that directory changes.
 */
function addToTiff(tiff: Uint8Array, date: ExifDate): Uint8Array | undefined {
  if (tiff.length < 8) return undefined;
  const order = ascii(tiff, 0, 2);
  if (order !== 'MM' && order !== 'II') return undefined;
  const little = order === 'II';
  if (dataView(tiff).getUint16(2, little) !== 42) return undefined;
  const main = readDirectory(tiff, dataView(tiff).getUint32(4, little), little);
  if (!main) return undefined;
  const pointer = main.entries.find(({ tag }) => tag === EXIF_IFD_POINTER);
  const exif = pointer
    ? readDirectory(tiff, dataView(pointer.bytes).getUint32(8, little), little)
    : { entries: [], next: 0 };
  if (!exif) return undefined;

  const out = new Appender(tiff);
  const text = (tag: number, value: string): Entry => {
    const bytes = asciiBytes(`${value}\0`);
    return entry(tag, TYPE_ASCII, bytes.length, out.append(bytes), little);
  };
  const added = [
    text(DATE_TIME_ORIGINAL, date.dateTime),
    text(OFFSET_TIME_ORIGINAL, date.offset),
  ];
  const kept = exif.entries.filter(
    ({ tag }) => tag !== DATE_TIME_ORIGINAL && tag !== OFFSET_TIME_ORIGINAL,
  );
  const exifAt = out.append(
    writeDirectory([...kept, ...added], exif.next, little),
  );
  if (pointer) {
    out.patchUint32(pointer.at + 8, exifAt, little);
  } else {
    const link = entry(EXIF_IFD_POINTER, TYPE_LONG, 1, exifAt, little);
    const mainAt = out.append(
      writeDirectory([...main.entries, link], main.next, little),
    );
    out.patchUint32(4, mainAt, little);
  }
  return out.bytes();
}

/** A directory's entry: its tag, and all 12 bytes of it. */
type Entry = { tag: number; bytes: Uint8Array };
type Directory = {
  entries: (Entry & { at: number })[];
  /** Where the next directory is (a thumbnail's, say), or 0. */
  next: number;
};

function readDirectory(
  tiff: Uint8Array,
  at: number,
  little: boolean,
): Directory | undefined {
  if (at < 8 || at + 2 > tiff.length) return undefined;
  const view = dataView(tiff);
  const count = view.getUint16(at, little);
  const end = at + 2 + count * ENTRY_BYTES;
  if (end > tiff.length) return undefined;
  const entries = Array.from({ length: count }, (_, i) => {
    const start = at + 2 + i * ENTRY_BYTES;
    return {
      at: start,
      tag: view.getUint16(start, little),
      bytes: tiff.subarray(start, start + ENTRY_BYTES),
    };
  });
  // Some writers leave off the last directory's `next`.
  const next = end + 4 <= tiff.length ? view.getUint32(end, little) : 0;
  return { entries, next };
}

/** Entries have to be in order of their tags. */
function writeDirectory(
  entries: Entry[],
  next: number,
  little: boolean,
): Uint8Array {
  const out = new Uint8Array(2 + entries.length * ENTRY_BYTES + 4);
  const view = dataView(out);
  view.setUint16(0, entries.length, little);
  [...entries]
    .sort((a, b) => a.tag - b.tag)
    .forEach(({ bytes }, i) => out.set(bytes, 2 + i * ENTRY_BYTES));
  view.setUint32(out.length - 4, next, little);
  return out;
}

function entry(
  tag: number,
  type: number,
  count: number,
  value: number,
  little: boolean,
): Entry {
  const bytes = new Uint8Array(ENTRY_BYTES);
  const view = dataView(bytes);
  view.setUint16(0, tag, little);
  view.setUint16(2, type, little);
  view.setUint32(4, count, little);
  view.setUint32(8, value, little);
  return { tag, bytes };
}

/** A copy of some bytes that more can be added to, each at an even offset as TIFF wants. */
class Appender {
  private readonly parts: Uint8Array[];
  private readonly start: Uint8Array;
  private length: number;

  constructor(start: Uint8Array) {
    this.start = copyOf(start);
    this.parts = [this.start];
    this.length = start.length;
  }

  /** Returns where they went. */
  append(bytes: Uint8Array): number {
    if (this.length % 2 === 1) this.push(new Uint8Array(1));
    const at = this.length;
    this.push(bytes);
    return at;
  }

  /** Changes a number in the bytes it started with. */
  patchUint32(at: number, value: number, little: boolean): void {
    dataView(this.start).setUint32(at, value, little);
  }

  bytes(): Uint8Array {
    return concat(...this.parts);
  }

  private push(bytes: Uint8Array): void {
    this.parts.push(bytes);
    this.length += bytes.length;
  }
}

// MARK: JPEG

const JPEG_START = Uint8Array.of(0xff, 0xd8);
const APP0 = 0xe0;
const APP1 = 0xe1;
const START_OF_SCAN = 0xda;
const EXIF_HEADER = 'Exif\0\0';
/** A segment's length is 16 bits, and counts itself. */
const MAX_SEGMENT = 0xffff;

function addToJpeg(file: Uint8Array, date: ExifDate): Uint8Array | undefined {
  const view = dataView(file);
  // Without EXIF, it goes after the JFIF header, which readers expect first.
  let insertAt = JPEG_START.length;
  let at = JPEG_START.length;
  while (at + 4 <= file.length) {
    if (file[at] !== 0xff) return undefined;
    const marker = file[at + 1];
    // Any number of 0xff can come before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === START_OF_SCAN) break;
    const end = at + 2 + view.getUint16(at + 2);
    if (end > file.length || end < at + 4) return undefined;
    if (marker === APP0 && at === insertAt) insertAt = end;
    if (
      marker === APP1 &&
      ascii(file, at + 4, EXIF_HEADER.length) === EXIF_HEADER
    ) {
      const tiff = file.subarray(at + 4 + EXIF_HEADER.length, end);
      return replace(file, at, end, exifSegment(addToTiff(tiff, date)));
    }
    at = end;
  }
  const segment = exifSegment(addToTiff(EMPTY_TIFF, date));
  return replace(file, insertAt, insertAt, segment);
}

function exifSegment(tiff: Uint8Array | undefined): Uint8Array | undefined {
  if (!tiff) return undefined;
  const length = 2 + EXIF_HEADER.length + tiff.length;
  if (length > MAX_SEGMENT) return undefined;
  return concat(
    Uint8Array.of(0xff, APP1, length >> 8, length & 0xff),
    asciiBytes(EXIF_HEADER),
    tiff,
  );
}

// MARK: PNG

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10);
/** A chunk's length, type and checksum, around its data. */
const CHUNK_OVERHEAD = 12;

function addToPng(file: Uint8Array, date: ExifDate): Uint8Array | undefined {
  const view = dataView(file);
  let afterHeader: number | undefined;
  let at = PNG_SIGNATURE.length;
  while (at + CHUNK_OVERHEAD <= file.length) {
    const type = ascii(file, at + 4, 4);
    const end = at + CHUNK_OVERHEAD + view.getUint32(at);
    if (end > file.length) return undefined;
    if (type === 'IHDR') afterHeader = end;
    if (type === 'eXIf') {
      const tiff = file.subarray(at + 8, end - 4);
      return replace(file, at, end, exifChunk(addToTiff(tiff, date)));
    }
    if (type === 'IEND') break;
    at = end;
  }
  if (afterHeader === undefined) return undefined;
  const chunk = exifChunk(addToTiff(EMPTY_TIFF, date));
  return replace(file, afterHeader, afterHeader, chunk);
}

function exifChunk(tiff: Uint8Array | undefined): Uint8Array | undefined {
  if (!tiff) return undefined;
  const typeAndData = concat(asciiBytes('eXIf'), tiff);
  return concat(uint32(tiff.length), typeAndData, uint32(crc32(typeAndData)));
}

/** PNG's checksum. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// MARK: movies

/** Seconds between 1904-01-01 (QuickTime's epoch) and 1970-01-01. */
const QUICKTIME_EPOCH_OFFSET_S = 2_082_844_800;

/**
 * Sets the movie's creation time, which every movie has a place for. Undefined if the date doesn't fit
 * there: 32 bits end in 2040.
 */
function addToMovie(
  file: Uint8Array,
  /** Where its `mvhd` box's contents start. */
  at: number,
  takenAt: number,
): Uint8Array | undefined {
  const seconds = Math.floor(takenAt / 1000) + QUICKTIME_EPOCH_OFFSET_S;
  if (seconds < 0 || (file[at] !== 1 && seconds > 0xffffffff)) return undefined;
  const out = copyOf(file);
  const view = dataView(out);
  // version/flags (4), then the creation time: 64 bits in version 1, else 32.
  if (out[at] === 1) view.setBigUint64(at + 4, BigInt(seconds));
  else view.setUint32(at + 4, seconds);
  return out;
}

// MARK: bytes

/** `file` with what's from `start` to `end` replaced, or undefined for nothing to put there. */
function replace(
  file: Uint8Array,
  start: number,
  end: number,
  bytes: Uint8Array | undefined,
): Uint8Array | undefined {
  if (!bytes) return undefined;
  return concat(file.subarray(0, start), bytes, file.subarray(end));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(
    parts.reduce((sum, { length }) => sum + length, 0),
  );
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Not `slice`, which for a Node `Buffer` is a view of the same bytes. */
function copyOf(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes);
}

function uint32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  dataView(out).setUint32(0, value);
  return out;
}

function startsWith(file: Uint8Array, start: Uint8Array): boolean {
  return start.every((byte, i) => file[i] === byte);
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
