// Run with `nx test photos-library-media` (Node's built-in test runner, through swc).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { addCaptureDate, exifDate } from './capture-date';
import { readMovieInfo } from './movie-info';
import { readPhotoMetadata } from './photo-metadata';

const LA = 'America/Los_Angeles';
const AT = Date.UTC(2021, 9, 24, 10, 28, 38);
const DATED = {
  exifDateTime: '2021:10:24 03:28:38',
  exifOffset: '-07:00',
};

// MARK: files

const bytes = (...parts: (string | number[] | Uint8Array)[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'string'
        ? Array.from(part, (c) => c.charCodeAt(0))
        : [...part],
    ),
  );
const u16 = (n: number, little = false) =>
  little ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff];
const u32 = (n: number, little = false) => {
  const big = [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  return little ? big.reverse() : big;
};

/** A TIFF with an orientation, and a directory of EXIF tags with a pixel width if `exif`. */
function tiff({ little = false, exif = true } = {}): Uint8Array {
  const s = (n: number) => u16(n, little);
  const l = (n: number) => u32(n, little);
  const orientation = [...s(0x0112), ...s(3), ...l(1), ...s(6), 0, 0];
  const pointer = [...s(0x8769), ...s(4), ...l(1), ...l(8 + 2 + 24 + 4)];
  const width = [...s(0xa002), ...s(4), ...l(1), ...l(3024)];
  return bytes(
    little ? 'II' : 'MM',
    s(42),
    l(8),
    s(exif ? 2 : 1),
    orientation,
    exif ? pointer : [],
    l(0),
    exif ? [...s(1), ...width, ...l(0)] : [],
  );
}

const JFIF = bytes([0xff, 0xe0], u16(7), 'JFIF\0');
const SCAN = bytes([0xff, 0xda], u16(2), [1, 2, 3, 0xff, 0, 4, 0xff, 0xd9]);

function jpeg(exif?: Uint8Array): Uint8Array {
  return bytes(
    [0xff, 0xd8],
    JFIF,
    exif ? bytes([0xff, 0xe1], u16(8 + exif.length), 'Exif\0\0', exif) : [],
    SCAN,
  );
}

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
/** A chunk with a made-up checksum, except where it matters. */
const chunk = (type: string, data: Uint8Array, crc = 0) =>
  bytes(u32(data.length), type, data, u32(crc));
const IHDR = chunk('IHDR', new Uint8Array(13));
const IDAT = chunk('IDAT', bytes('pixels'));
const IEND = chunk('IEND', new Uint8Array(0));

const box = (type: string, ...parts: Uint8Array[]) => {
  const body = bytes(...parts);
  return bytes(u32(8 + body.length), type, body);
};
/** A movie whose `mvhd` has this creation time, in seconds since 1904. */
function movie(created: number, version = 0): Uint8Array {
  const time = version === 1 ? [0, 0, 0, 0, ...u32(created)] : u32(created);
  const mvhd = bytes([version, 0, 0, 0], time, new Uint8Array(100));
  return bytes(
    box('ftyp', bytes('qt  ')),
    box('mdat', bytes('frames')),
    box('moov', box('mvhd', mvhd)),
  );
}
const movieInfo = (file: Uint8Array) =>
  readMovieInfo(file.length, (start, end) =>
    Promise.resolve(file.subarray(start, end + 1)),
  );

async function add(file: Uint8Array): Promise<Uint8Array> {
  const before = file.slice();
  // As S3 gives it: a Buffer's `slice` doesn't copy.
  const given = Buffer.from(file);
  const dated = await addCaptureDate(given, AT, LA);
  assert.deepEqual(
    new Uint8Array(given),
    before,
    'the file it was given is left alone',
  );
  assert.ok(dated);
  return dated;
}

// MARK: tests

describe('exifDate', () => {
  it("is the zone's local time, with its offset then", () => {
    const date = (at: number, zone: string) => {
      const { dateTime, offset } = exifDate(at, zone);
      return `${dateTime} ${offset}`;
    };
    assert.equal(date(AT, LA), '2021:10:24 03:28:38 -07:00');
    assert.equal(
      date(Date.UTC(2021, 11, 25, 8, 0, 0, 999), LA),
      '2021:12:25 00:00:00 -08:00',
    );
    assert.equal(date(AT, 'Asia/Kolkata'), '2021:10:24 15:58:38 +05:30');
    assert.equal(date(AT, 'UTC'), '2021:10:24 10:28:38 +00:00');
  });
});

describe('addCaptureDate', () => {
  it('adds EXIF to a JPEG that has none, after its JFIF header', async () => {
    const dated = await add(jpeg());
    assert.deepEqual(await readPhotoMetadata(dated), DATED);
    assert.deepEqual(
      dated.slice(0, 2 + JFIF.length),
      bytes([0xff, 0xd8], JFIF),
    );
    assert.deepEqual(dated.slice(-SCAN.length), SCAN);
  });

  it('keeps the EXIF a JPEG has, in either byte order', async () => {
    for (const little of [false, true]) {
      const dated = await add(jpeg(tiff({ little })));
      assert.deepEqual(await readPhotoMetadata(dated), {
        ...DATED,
        orientation: 6,
        width: 3024,
      });
      assert.deepEqual(dated.slice(-SCAN.length), SCAN);
    }
  });

  it('adds the EXIF directory if only the main one is there', async () => {
    const dated = await add(jpeg(tiff({ exif: false })));
    assert.deepEqual(await readPhotoMetadata(dated), {
      ...DATED,
      orientation: 6,
    });
  });

  it('adds EXIF to a PNG, with or without some', async () => {
    const plain = bytes(PNG_START, IHDR, IDAT, IEND);
    const dated = await add(plain);
    const { exifDateTime, exifOffset } = await readPhotoMetadata(dated);
    assert.deepEqual({ exifDateTime, exifOffset }, DATED);
    assert.deepEqual(
      dated.slice(-(IDAT.length + IEND.length)),
      bytes(IDAT, IEND),
    );

    const withExif = bytes(PNG_START, IHDR, chunk('eXIf', tiff()), IDAT, IEND);
    const both = await readPhotoMetadata(await add(withExif));
    assert.equal(both.exifDateTime, DATED.exifDateTime);
    assert.equal(both.orientation, 6);
  });

  it("sets a movie's creation time, in either version", async () => {
    for (const version of [0, 1]) {
      const file = movie(0, version);
      const dated = await add(file);
      assert.equal((await movieInfo(dated)).creationTime, AT);
      assert.equal(dated.length, file.length);
    }
  });

  it("dates an old MOV, which doesn't start with ftyp", async () => {
    const file = movie(0);
    const old = file.slice(box('ftyp', bytes('qt  ')).length);
    assert.equal((await movieInfo(await add(old))).creationTime, AT);
  });

  it("replaces an unset clock's date", async () => {
    const unset = await addCaptureDate(jpeg(), Date.UTC(1980, 0, 2), LA);
    assert.ok(unset);
    assert.deepEqual(await readPhotoMetadata(await add(unset)), DATED);
  });

  it("replaces a date that isn't on the calendar", async () => {
    const dated = await add(jpeg());
    const text = (value: string) => Buffer.from(value, 'latin1');
    const at = Buffer.from(dated).indexOf(text('2021:10:24'));
    for (const wrong of ['2024:13:01', '2023:02:29', '2024:00:10']) {
      const file = dated.slice();
      file.set(text(wrong), at);
      assert.deepEqual(await readPhotoMetadata(await add(file)), DATED);
    }
  });

  it("leaves alone a movie whose creation time can't hold the date", async () => {
    const late = Date.UTC(2041, 0, 1);
    assert.equal(await addCaptureDate(movie(0), late, LA), undefined);
    const dated = await addCaptureDate(movie(0, 1), late, LA);
    assert.ok(dated);
    assert.equal((await movieInfo(dated)).creationTime, late);
  });

  it('leaves alone a file that has a date', async () => {
    assert.equal(await addCaptureDate(await add(jpeg()), 0, LA), undefined);
    const dated = await add(movie(0));
    assert.equal(await addCaptureDate(dated, 0, LA), undefined);
  });

  it("leaves alone what it can't add one to", async () => {
    const heic = bytes(box('ftyp', bytes('heic')), box('meta', bytes('x')));
    for (const file of [heic, bytes('GIF89a'), bytes('BM'), bytes('')]) {
      assert.equal(await addCaptureDate(file, AT, LA), undefined);
    }
  });

  it("doesn't grow EXIF past what a JPEG can hold", async () => {
    const full = bytes(tiff(), new Uint8Array(0xffff - 8 - tiff().length));
    const file = Buffer.from(jpeg(full));
    const before = new Uint8Array(file);
    assert.equal(await addCaptureDate(file, AT, LA), undefined);
    // It's downloaded as it was.
    assert.deepEqual(new Uint8Array(file), before);
  });
});
