// Run with `nx test photos-library-media` (Node's built-in test runner, through swc).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { readContentIdentifier } from './content-identifier';
import { readMovieInfo } from './movie-info';
import { appleContentIdentifier, readPhotoMetadata } from './photo-metadata';
import { isSidecar, readSidecarDate } from './sidecar-date';

const LIVE_ID = 'A9C39DCE-68F8-44D7-8938-BB906A0DC209';

// MARK: bytes

/** An ISO box: size, type, then the body. */
function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(...parts);
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(ascii(type), 4);
  out.set(body, 8);
  return out;
}
const ascii = (text: string) => new TextEncoder().encode(text);
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function bytes(size: number, write?: (view: DataView) => void): Uint8Array {
  const out = new Uint8Array(size);
  write?.(new DataView(out.buffer));
  return out;
}
const reader =
  (file: Uint8Array) =>
  (start: number, end: number): Promise<Uint8Array> =>
    Promise.resolve(file.subarray(start, end + 1));

// MARK: movie info

/** A QuickTime `meta` box with these mdta keys and their text values. */
function quickTimeMeta(values: Record<string, string>): Uint8Array {
  const entries = Object.keys(values).map((name) =>
    concat(
      bytes(4, (v) => v.setUint32(0, 8 + name.length)),
      ascii('mdta'),
      ascii(name),
    ),
  );
  const keys = box(
    'keys',
    bytes(8, (v) => v.setUint32(4, entries.length)),
    ...entries,
  );
  const items = Object.values(values).map((value, i) =>
    box(
      // The item's type is its 1-based index, as a big-endian uint32.
      String.fromCharCode(0, 0, 0, i + 1),
      box(
        'data',
        bytes(8, (v) => v.setUint32(0, 1)),
        ascii(value),
      ),
    ),
  );
  return box(
    'meta',
    box('hdlr', new Uint8Array(24)),
    keys,
    box('ilst', ...items),
  );
}

/** A movie like an iPhone's: ftyp, a big mdat, then moov. */
function iphoneMovie(apple: Record<string, string>): Uint8Array {
  const created = Date.UTC(2022, 5, 12, 22, 30, 12) / 1000 + 2_082_844_800;
  const mvhd = box(
    'mvhd',
    bytes(100, (v) => {
      v.setUint32(4, created); // creation time
      v.setUint32(12, 600); // timescale
      v.setUint32(16, 600 * 12.5); // duration: 12.5s
    }),
  );
  const tkhd = box(
    'tkhd',
    bytes(84, (v) => {
      // version 0: flags, times, track ID, reserved, duration take 24 bytes; then 16 more.
      const matrix = 40;
      // 90° clockwise: a=0, b=1, c=-1, d=0, w=1.
      v.setInt32(matrix + 4, 65536);
      v.setInt32(matrix + 12, -65536);
      v.setInt32(matrix + 32, 1 << 30);
      v.setUint32(matrix + 36, 3840 * 65536);
      v.setUint32(matrix + 40, 2160 * 65536);
    }),
  );
  const hdlr = box('hdlr', bytes(4), ascii('mhlr'), ascii('vide'), bytes(12));
  const colr = box(
    'colr',
    ascii('nclx'),
    bytes(7, (v) => {
      v.setUint16(0, 9); // BT.2020 primaries
      v.setUint16(2, 18); // HLG
      v.setUint16(4, 9);
    }),
  );
  const hvc1 = box(
    'hvc1',
    new Uint8Array(78),
    box('hvcC', new Uint8Array(4)),
    colr,
  );
  const stsd = box(
    'stsd',
    bytes(8, (v) => v.setUint32(4, 1)),
    hvc1,
  );
  const trak = box(
    'trak',
    tkhd,
    box('mdia', hdlr, box('minf', box('stbl', stsd))),
  );
  return concat(
    box('ftyp', ascii('qt  '), new Uint8Array(4)),
    box('mdat', new Uint8Array(2_000_000)),
    box('moov', mvhd, trak, quickTimeMeta(apple)),
  );
}

describe('readMovieInfo', () => {
  it("reads an iPhone movie's metadata with a few small reads", async () => {
    const file = iphoneMovie({
      'com.apple.quicktime.creationdate': '2022-06-12T15:30:12-0700',
    });
    let bytesRead = 0;
    const info = await readMovieInfo(file.length, (start, end) => {
      const chunk = file.subarray(start, end + 1);
      bytesRead += chunk.length;
      return Promise.resolve(chunk);
    });
    assert.deepEqual(info, {
      durationMs: 12_500,
      creationTime: Date.UTC(2022, 5, 12, 22, 30, 12),
      width: 3840,
      height: 2160,
      rotationDeg: 90,
      hdr: true,
      appleCreationDate: '2022-06-12T15:30:12-0700',
    });
    assert.ok(bytesRead < 2_000, `read ${bytesRead} bytes`);
  });

  it("reads a Live Photo video's content identifier", async () => {
    const file = iphoneMovie({
      'com.apple.quicktime.make': 'Apple',
      'com.apple.quicktime.content.identifier': LIVE_ID,
      'com.apple.quicktime.creationdate': '2019-02-03T15:57:32-0800',
    });
    const info = await readMovieInfo(file.length, reader(file));
    assert.equal(info.contentIdentifier, LIVE_ID);
    assert.equal(info.appleCreationDate, '2019-02-03T15:57:32-0800');
  });

  it('fails without a moov', async () => {
    const file = box('ftyp', ascii('isom'));
    await assert.rejects(readMovieInfo(file.length, reader(file)), /No moov/);
  });
});

// MARK: photo metadata

/** Apple's MakerNote: its header, then an IFD (offsets from the MakerNote's start). */
function appleMakerNote(
  entries: { tag: number; text: string }[],
  order: 'MM' | 'II' = 'MM',
): Uint8Array {
  const little = order === 'II';
  const texts = entries.map(({ text }) => ascii(`${text}\0`));
  const ifdAt = 14;
  let dataAt = ifdAt + 2 + entries.length * 12 + 4;
  const out = new Uint8Array(dataAt + texts.reduce((n, t) => n + t.length, 0));
  const v = new DataView(out.buffer);
  out.set(ascii('Apple iOS\0'), 0);
  v.setUint16(10, 1);
  out.set(ascii(order), 12);
  v.setUint16(ifdAt, entries.length, little);
  entries.forEach(({ tag }, i) => {
    const text = texts[i] ?? new Uint8Array();
    const at = ifdAt + 2 + i * 12;
    v.setUint16(at, tag, little);
    v.setUint16(at + 2, 2, little);
    v.setUint32(at + 4, text.length, little);
    v.setUint32(at + 8, dataAt, little);
    out.set(text, dataAt);
    dataAt += text.length;
  });
  return out;
}

/**
 * A JPEG that's just EXIF: SOI, an APP1 with IFD0 (orientation) and an EXIF IFD (capture time,
 * offset, and a MakerNote if given), EOI.
 */
function jpegWithExif(
  dateTime: string,
  offset: string,
  orientation: number,
  makerNote?: Uint8Array,
): Uint8Array {
  const values: { tag: number; type: number; data: Uint8Array }[] = [
    { tag: 0x9003, type: 2, data: ascii(`${dateTime}\0`) },
    { tag: 0x9011, type: 2, data: ascii(`${offset}\0`) },
    ...(makerNote ? [{ tag: 0x927c, type: 7, data: makerNote }] : []),
  ];
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + 2 * 12 + 4;
  let dataAt = exifAt + 2 + values.length * 12 + 4;
  const tiff = new Uint8Array(
    dataAt + values.reduce((n, { data }) => n + data.length, 0),
  );
  const v = new DataView(tiff.buffer);
  tiff.set(ascii('II'), 0);
  v.setUint16(2, 42, true);
  v.setUint32(4, ifd0At, true);
  const entry = (
    at: number,
    tag: number,
    type: number,
    count: number,
    value: number,
  ) => {
    v.setUint16(at, tag, true);
    v.setUint16(at + 2, type, true);
    v.setUint32(at + 4, count, true);
    if (type === 3) v.setUint16(at + 8, value, true);
    else v.setUint32(at + 8, value, true);
  };
  v.setUint16(ifd0At, 2, true);
  entry(ifd0At + 2, 0x0112, 3, 1, orientation);
  entry(ifd0At + 14, 0x8769, 4, 1, exifAt);
  v.setUint16(exifAt, values.length, true);
  values.forEach(({ tag, type, data }, i) => {
    entry(exifAt + 2 + i * 12, tag, type, data.length, dataAt);
    tiff.set(data, dataAt);
    dataAt += data.length;
  });
  const app1 = concat(ascii('Exif\0\0'), tiff);
  const header = bytes(4, (h) => {
    h.setUint16(0, 0xffe1);
    h.setUint16(2, app1.length + 2);
  });
  return concat(
    new Uint8Array([0xff, 0xd8]),
    header,
    app1,
    new Uint8Array([0xff, 0xd9]),
  );
}

describe('readPhotoMetadata', () => {
  it('reads the capture time, offset and orientation as EXIF has them', async () => {
    const jpeg = jpegWithExif('2022:06:12 15:30:12', '-07:00', 6);
    assert.deepEqual(await readPhotoMetadata(jpeg), {
      exifDateTime: '2022:06:12 15:30:12',
      exifOffset: '-07:00',
      orientation: 6,
    });
  });

  it("reads a Live Photo still's content identifier from Apple's MakerNote", async () => {
    const makerNote = appleMakerNote([
      { tag: 0x0011, text: LIVE_ID },
      { tag: 0x0015, text: 'BA56E169-1EA6-49A3-A7C7-D68474304750' },
    ]);
    const jpeg = jpegWithExif('2019:02:03 15:57:33', '-08:00', 1, makerNote);
    const metadata = await readPhotoMetadata(jpeg);
    assert.equal(metadata.contentIdentifier, LIVE_ID);
    assert.equal(metadata.exifDateTime, '2019:02:03 15:57:33');
  });
});

describe('appleContentIdentifier', () => {
  it('reads either byte order', () => {
    for (const order of ['MM', 'II'] as const) {
      assert.equal(
        appleContentIdentifier(
          appleMakerNote([{ tag: 0x0011, text: LIVE_ID }], order),
        ),
        LIVE_ID,
      );
    }
  });

  it("is undefined for another maker's note, or Apple's without one", () => {
    const other = appleMakerNote([{ tag: 0x0011, text: LIVE_ID }]);
    other.set(ascii('Nikon'), 0);
    assert.equal(appleContentIdentifier(other), undefined);
    assert.equal(
      appleContentIdentifier(appleMakerNote([{ tag: 0x0015, text: 'x' }])),
      undefined,
    );
    assert.equal(appleContentIdentifier(new Uint8Array(4)), undefined);
  });
});

// MARK: content identifiers

describe('readContentIdentifier', () => {
  it("reads a still's and its video's, which match", async () => {
    const still = jpegWithExif(
      '2019:02:03 15:57:33',
      '-08:00',
      1,
      appleMakerNote([{ tag: 0x0011, text: LIVE_ID }]),
    );
    const movie = iphoneMovie({
      'com.apple.quicktime.content.identifier': LIVE_ID,
    });
    assert.equal(
      await readContentIdentifier(
        { name: 'IMG_0128.JPEG', size: still.length },
        reader(still),
      ),
      LIVE_ID,
    );
    assert.equal(
      await readContentIdentifier(
        { name: 'IMG_0128.mov', size: movie.length },
        reader(movie),
      ),
      LIVE_ID,
    );
  });

  it("is undefined for files that don't have one, or can't be read", async () => {
    const plain = jpegWithExif('2022:06:12 15:30:12', '-07:00', 1);
    const movie = iphoneMovie({
      'com.apple.quicktime.creationdate': '2022-06-12T15:30:12-0700',
    });
    const garbage = new Uint8Array(64).fill(7);
    for (const [name, file] of [
      ['plain.jpg', plain],
      ['plain.mov', movie],
      ['broken.mov', garbage],
      ['broken.heic', garbage],
      ['clip.mp4', movie],
    ] as const) {
      assert.equal(
        await readContentIdentifier({ name, size: file.length }, reader(file)),
        undefined,
        name,
      );
    }
  });
});

// MARK: sidecars

describe('isSidecar', () => {
  it('goes by the extension, whatever its case', () => {
    assert.equal(isSidecar('IMG_1.xmp'), true);
    assert.equal(isSidecar('IMG_1.XMP'), true);
    assert.equal(isSidecar('IMG_1.jpg'), false);
    assert.equal(isSidecar('.xmp'), false);
  });
});

describe('readSidecarDate', () => {
  const sidecar = (inner: string, attributes = '') =>
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description rdf:about="" ${attributes}>${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`;
  const at = Date.UTC(2021, 9, 24, 10, 28, 38);

  it('reads the date as an element', () => {
    const xmp = sidecar(
      '<photoshop:DateCreated>2021-10-24T03:28:38-07:00</photoshop:DateCreated>',
    );
    assert.equal(readSidecarDate(xmp), at);
  });

  it('reads an element that has attributes of its own', () => {
    const xmp = sidecar(
      '<photoshop:DateCreated xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">2021-10-24T10:28:38Z</photoshop:DateCreated>',
    );
    assert.equal(readSidecarDate(xmp), at);
  });

  it('reads the date as an attribute', () => {
    const xmp = sidecar('', 'photoshop:DateCreated="2021-10-24T10:28:38Z"');
    assert.equal(readSidecarDate(xmp), at);
  });

  it('prefers when it was taken to when the file was made', () => {
    const xmp = sidecar(
      '<xmp:CreateDate>2024-02-06T00:00:00Z</xmp:CreateDate>' +
        '<exif:DateTimeOriginal>2021-10-24T03:28:38-07:00</exif:DateTimeOriginal>',
    );
    assert.equal(readSidecarDate(xmp), at);
  });

  it('gives nothing without a date and time', () => {
    assert.equal(readSidecarDate(''), undefined);
    assert.equal(readSidecarDate(sidecar('')), undefined);
    for (const value of [
      '2021-10-24',
      'yesterday',
      '2021-13-45T99:00:00Z',
      '2021-02-30T10:00:00Z',
    ]) {
      const xmp = sidecar(
        `<photoshop:DateCreated>${value}</photoshop:DateCreated>`,
      );
      assert.equal(readSidecarDate(xmp), undefined);
    }
  });
});
