// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// The package's entry can't load on Node's type stripping (extensionless imports, and bullmq);
// job.ts only imports zod, so the worker's own request validation runs here as it is.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { ffmpegRequestSchema } from '../../../../../../platform/ffmpeg/contracts/src/lib/job.ts';
import {
  attachmentDisposition,
  uploadedOriginalKey,
} from '../uploads/upload-objects.ts';

import {
  captureTime,
  dateInName,
  parseOffset,
  zonedToUtc,
} from './capture-time.ts';
import {
  buildItemRequest,
  derivativeKey,
  type ItemJobInput,
  PRESETS,
  toDelete,
} from './ffmpeg-requests.ts';
import { mediaFormat } from './media-format.ts';

const LA = 'America/Los_Angeles';

// MARK: media formats

describe('mediaFormat', () => {
  it('knows the album formats, in any case', () => {
    assert.equal(mediaFormat('a/IMG_1.JPG'), 'jpeg');
    assert.equal(mediaFormat('a/IMG_1.heif'), 'heic');
    assert.equal(mediaFormat('a/scan.BMP'), 'bmp');
    assert.equal(mediaFormat('a/clip.Mp4'), 'mp4');
    assert.equal(mediaFormat('a/raw.NEF'), undefined);
    assert.equal(mediaFormat('a.dir/noext'), undefined);
  });
});

// MARK: capture time

describe('captureTime', () => {
  const base = {
    fileName: 'IMG_1.HEIC',
    albumName: 'Party',
    lastModified: Date.UTC(2026, 0, 1),
  };

  it('uses the sidecar over everything else', () => {
    const sidecarTakenAt = Date.UTC(2021, 9, 24, 10, 28, 38);
    assert.deepEqual(
      captureTime(
        {
          ...base,
          sidecarTakenAt,
          exifDateTime: '2022:06:12 15:30:12',
          exifOffset: '-07:00',
        },
        LA,
      ),
      { takenAt: sidecarTakenAt, source: 'sidecar' },
    );
  });

  it('uses EXIF with its offset', () => {
    const { takenAt, source } = captureTime(
      { ...base, exifDateTime: '2022:06:12 15:30:12', exifOffset: '-07:00' },
      LA,
    );
    assert.equal(source, 'metadata');
    assert.equal(new Date(takenAt).toISOString(), '2022-06-12T22:30:12.000Z');
  });

  it("uses Apple's creation date before EXIF without an offset", () => {
    const { takenAt, source } = captureTime(
      {
        ...base,
        exifDateTime: '2022:06:12 15:30:12',
        appleCreationDate: '2022-06-12T15:30:12+0200',
      },
      LA,
    );
    assert.equal(source, 'metadata');
    assert.equal(new Date(takenAt).toISOString(), '2022-06-12T13:30:12.000Z');
  });

  it('reads EXIF without an offset in the default zone, with DST', () => {
    const summer = captureTime(
      { ...base, exifDateTime: '2022:06:12 15:30:12' },
      LA,
    );
    const winter = captureTime(
      { ...base, exifDateTime: '2022:12:12 15:30:12' },
      LA,
    );
    assert.equal(summer.source, 'metadataLocal');
    assert.equal(
      new Date(summer.takenAt).toISOString(),
      '2022-06-12T22:30:12.000Z',
    );
    assert.equal(
      new Date(winter.takenAt).toISOString(),
      '2022-12-12T23:30:12.000Z',
    );
  });

  it("falls back to mvhd, then the file name, the album's name, and upload time", () => {
    const mvhd = Date.UTC(2021, 4, 1, 12);
    assert.deepEqual(captureTime({ ...base, mvhdCreationTime: mvhd }, LA), {
      takenAt: mvhd,
      source: 'mvhd',
    });
    const named = captureTime(
      { ...base, fileName: 'PXL_20220612_153012345.jpg' },
      LA,
    );
    assert.equal(named.source, 'filename');
    assert.equal(
      new Date(named.takenAt).toISOString(),
      '2022-06-12T22:30:12.000Z',
    );
    const dated = captureTime(
      { ...base, albumName: '2022-06-12 GRADUATION!' },
      LA,
    );
    assert.equal(dated.source, 'folder');
    assert.equal(
      new Date(dated.takenAt).toISOString(),
      '2022-06-12T19:00:00.000Z',
    );
    assert.deepEqual(captureTime(base, LA), {
      takenAt: base.lastModified,
      source: 'lastModified',
    });
  });

  it('skips zeroed and impossible dates', () => {
    const zeroed = captureTime(
      { ...base, exifDateTime: '0000:00:00 00:00:00', mvhdCreationTime: 0 },
      LA,
    );
    assert.equal(zeroed.source, 'lastModified');
    const future = captureTime(
      { ...base, exifDateTime: '2099:01:01 00:00:00', exifOffset: 'Z' },
      LA,
      Date.UTC(2026, 0, 1),
    );
    assert.equal(future.source, 'lastModified');
  });
});

describe('dateInName', () => {
  it('reads the usual camera and app names', () => {
    assert.deepEqual(
      dateInName('IMG_20220612_153012.jpg'),
      [2022, 5, 12, 15, 30, 12],
    );
    assert.deepEqual(
      dateInName('20220612_153012.mp4'),
      [2022, 5, 12, 15, 30, 12],
    );
    assert.deepEqual(
      dateInName('WhatsApp Image 2022-06-12 at 15.30.12.jpeg'),
      [2022, 5, 12, 15, 30, 12],
    );
    assert.deepEqual(
      dateInName('Screenshot 2022-06-12 at 3.30.12 PM.png'),
      [2022, 5, 12, 12, 0, 0],
    );
  });

  it("doesn't find dates in plain numbers", () => {
    assert.equal(dateInName('IMG_5974.HEIC'), null);
    assert.equal(dateInName('DSC01234.JPG'), null);
  });
});

describe('time zones', () => {
  it('parses offsets', () => {
    assert.equal(parseOffset('-07:00'), -420);
    assert.equal(parseOffset('+0530'), 330);
    assert.equal(parseOffset('Z'), 0);
    assert.equal(parseOffset('nope'), null);
  });

  it('converts wall time around a DST change', () => {
    // 2022-03-13 01:30 PST is before the jump; 03:30 PDT after it.
    assert.equal(
      new Date(zonedToUtc([2022, 2, 13, 1, 30, 0], LA)).toISOString(),
      '2022-03-13T09:30:00.000Z',
    );
    assert.equal(
      new Date(zonedToUtc([2022, 2, 13, 3, 30, 0], LA)).toISOString(),
      '2022-03-13T10:30:00.000Z',
    );
  });
});

// MARK: ffmpeg requests

describe('buildItemRequest', () => {
  const input = (overrides: Partial<ItemJobInput>): ItemJobInput => ({
    itemId: 'item1',
    token: '0123456789abcdef',
    kind: 'photo',
    format: 'jpeg',
    original: { bucket: 'originals', key: 'A/IMG_1.JPG' },
    media: {},
    derivatives: ['thumb', 'display'],
    ...overrides,
  });
  const build = (overrides: Partial<ItemJobInput>) => {
    const built = buildItemRequest(input(overrides), 'derived');
    // Every request has to pass the worker's own validation.
    ffmpegRequestSchema.parse(built.request);
    return built;
  };
  const allArgs = (built: ReturnType<typeof build>) =>
    built.request.steps.flatMap((step) => step.args).join(' ');

  it('makes both stills of a photo from one decode', () => {
    const built = build({});
    assert.equal(built.request.steps.length, 1);
    assert.deepEqual(built.outputs, {
      thumb: { bucket: 'derived', key: 'item1/01234567/thumb.webp' },
      display: { bucket: 'derived', key: 'item1/01234567/display.webp' },
    });
    assert.match(allArgs(built), /split=2/);
    assert.equal(built.priority, PRESETS.priority.photo);
  });

  it('decodes a HEIC to a plain image first', () => {
    const built = build({
      format: 'heic',
      original: { bucket: 'o', key: 'A/1.HEIC' },
    });
    assert.equal(built.request.steps.length, 2);
    assert.deepEqual(built.request.steps[0]?.args, [
      '-i',
      '{{ in:src }}',
      '-frames:v',
      '1',
      '{{ tmp:full.png }}',
    ]);
    assert.ok(built.request.steps[1]?.args.includes('{{ tmp:full.png }}'));
  });

  it('keeps an animated GIF animated for display', () => {
    const built = build({ format: 'gif' });
    assert.equal(built.request.steps.length, 2);
    assert.ok(built.request.steps[1]?.args.includes('-loop'));
  });

  it('makes a BMP into stills in one step', () => {
    const built = build({
      format: 'bmp',
      original: { bucket: 'o', key: 'A/scan.bmp' },
    });
    assert.equal(built.request.steps.length, 1);
    assert.deepEqual(Object.keys(built.outputs), ['thumb', 'display']);
  });

  it("makes a Live Photo's hover loop from its motion, tone mapped if HDR", () => {
    const built = build({
      motion: { bucket: 'originals', key: 'A/IMG_1.MOV' },
      media: { motionHdr: true },
      derivatives: ['thumb', 'display', 'hover'],
    });
    assert.equal(built.outputs.hover?.key, 'item1/01234567/hover.mp4');
    assert.match(allArgs(built), /\{\{ in:motion \}\}.*tonemap=tonemap=hable/);
  });

  it("makes only a Live Photo's hover loop, reading only its motion", () => {
    // What reprocessing a photo that just got its motion asks for.
    const built = build({
      format: 'heic',
      original: { bucket: 'o', key: 'A/IMG_1.HEIC' },
      motion: { bucket: 'originals', key: 'A/IMG_1.MOV' },
      derivatives: ['hover'],
    });
    assert.deepEqual(Object.keys(built.request.inputs), ['motion']);
    assert.equal(built.request.steps.length, 1);
    assert.deepEqual(Object.keys(built.outputs), ['hover']);
  });

  it("makes a Live Photo's preview from its motion, full size with its sound", () => {
    const built = build({
      motion: { bucket: 'originals', key: 'A/IMG_1.MOV' },
      media: { motionHdr: true },
      derivatives: ['thumb', 'display', 'hover', 'preview'],
    });
    assert.equal(built.outputs.preview?.key, 'item1/01234567/preview.mp4');
    const preview = built.request.steps.find((step) =>
      step.args.includes('{{ out:preview }}'),
    );
    const args = preview?.args.join(' ') ?? '';
    assert.match(args, /-i \{\{ in:motion \}\}/);
    assert.match(args, /-map 0:a:0\? .*-c:a aac/);
    assert.match(args, /tonemap=tonemap=hable/);
    assert.match(args, new RegExp(`min\\(${PRESETS.preview.maxSize},iw\\)`));
  });

  it("makes only a Live Photo's preview, reading only its motion", () => {
    // What the backfill of Live Photos' previews asks for.
    const built = build({
      format: 'heic',
      original: { bucket: 'o', key: 'A/IMG_1.HEIC' },
      motion: { bucket: 'originals', key: 'A/IMG_1.MOV' },
      derivatives: ['preview'],
    });
    assert.deepEqual(Object.keys(built.request.inputs), ['motion']);
    assert.equal(built.request.steps.length, 1);
    assert.deepEqual(Object.keys(built.outputs), ['preview']);
  });

  it("can't make a preview for a photo without motion", () => {
    assert.throws(() => build({ derivatives: ['preview'] }), /no motion/);
  });

  it("can't make a hover loop for a photo without motion", () => {
    assert.throws(() => build({ derivatives: ['hover'] }), /no motion/);
  });

  it("makes a video's stills and hover loop from its preview", () => {
    const built = build({
      kind: 'video',
      format: 'mov',
      original: { bucket: 'originals', key: 'A/clip.MOV' },
      media: { durationMs: 40_000, hdr: true },
      derivatives: ['thumb', 'display', 'hover', 'preview'],
    });
    const [preview, stills, hover] = built.request.steps;
    assert.ok(preview?.args.includes('{{ out:preview }}'));
    assert.match(preview?.args.join(' ') ?? '', /tonemap/);
    assert.equal(preview?.expectedDurationMs, 40_000);
    assert.ok(stills?.args.includes('{{ out:preview }}'));
    assert.match(hover?.args.join(' ') ?? '', /fps=20\/40\.000/);
    // Already SDR, so no second tone mapping.
    assert.doesNotMatch(
      `${stills?.args.join(' ')} ${hover?.args.join(' ')}`,
      /tonemap/,
    );
    assert.equal(built.priority, PRESETS.priority.video);
    assert.equal(built.request.timeoutMs, PRESETS.timeout.minMs);
  });

  it('reprocesses just a hover loop from the original, with a longer timeout for long videos', () => {
    const built = build({
      kind: 'video',
      format: 'mp4',
      media: { durationMs: 2 * 60_000, hdr: true },
      derivatives: ['hover'],
    });
    assert.equal(built.request.steps.length, 1);
    assert.match(allArgs(built), /\{\{ in:src \}\}.*tonemap/);
    assert.equal(built.request.timeoutMs, 30 * 60_000);
  });

  it('tone maps HDR after scaling it down, and decodes it in hardware', () => {
    const video = (hdr: boolean, derivatives: ItemJobInput['derivatives']) =>
      build({
        kind: 'video',
        format: 'mov',
        media: { durationMs: 40_000, hdr },
        derivatives,
      }).request.steps[0]?.args.join(' ') ?? '';
    for (const kind of ['preview', 'hover'] as const) {
      assert.match(
        video(true, [kind]),
        /^-hwaccel videotoolbox -i \{\{ in:src \}\}.*scale=w=.*tonemap=/,
      );
      assert.match(video(false, [kind]), /^-i .*scale=w=.*format=yuv420p/);
    }
    const motion = build({
      motion: { bucket: 'originals', key: 'A/IMG_1.MOV' },
      media: { motionHdr: true },
      derivatives: ['hover', 'preview'],
    });
    assert.equal(motion.request.steps.length, 2);
    for (const { args } of motion.request.steps) {
      assert.match(
        args.join(' '),
        /^-hwaccel videotoolbox -i \{\{ in:motion \}\}.*scale=w=.*tonemap=/,
      );
    }
  });

  it("caps a very long video's timeout", () => {
    const built = build({
      kind: 'video',
      format: 'mp4',
      media: { durationMs: 30 * 60_000 },
      derivatives: ['hover'],
    });
    assert.equal(built.request.timeoutMs, PRESETS.timeout.maxMs);
  });

  it('names derivative keys by item, job and kind', () => {
    assert.equal(
      derivativeKey('abc', 'f00dfeed1234', 'preview'),
      'abc/f00dfeed/preview.mp4',
    );
  });
});

describe('toDelete', () => {
  const at = (key: string, bucket = 'derived') => ({ bucket, key });
  const outputs = [
    at('item1/bbbbbbbb/thumb.webp'),
    at('item1/bbbbbbbb/display.webp'),
  ];

  it("deletes what a saved job replaced, never the job's own outputs", () => {
    const deleted = toDelete(
      outputs,
      {
        applied: true,
        inUse: outputs,
        garbage: [at('item1/aaaaaaaa/thumb.webp')],
      },
      'derived',
    );
    assert.deepEqual(deleted, [at('item1/aaaaaaaa/thumb.webp')]);
  });

  it("keeps a retried job's outputs, and finishes deleting its garbage", () => {
    // The first attempt saved them, then failed to delete what they replaced.
    const deleted = toDelete(
      outputs,
      {
        applied: false,
        inUse: outputs,
        garbage: [at('item1/aaaaaaaa/thumb.webp')],
      },
      'derived',
    );
    assert.deepEqual(deleted, [at('item1/aaaaaaaa/thumb.webp')]);
  });

  it("deletes a superseded job's outputs, and only those", () => {
    // A newer job (cccccccc) may be uploading; nothing names its files, so they're safe.
    const deleted = toDelete(
      outputs,
      { applied: false, inUse: [at('item1/aaaaaaaa/thumb.webp')], garbage: [] },
      'derived',
    );
    assert.deepEqual(deleted, outputs);
  });

  it('never deletes what the item uses, or anything outside the derived bucket', () => {
    const deleted = toDelete(
      [],
      {
        applied: true,
        inUse: [at('item1/aaaaaaaa/thumb.webp')],
        garbage: [
          at('item1/aaaaaaaa/thumb.webp'),
          at('album/IMG_1.JPG', 'originals'),
        ],
      },
      'derived',
    );
    assert.deepEqual(deleted, []);
  });
});

describe('uploaded originals', () => {
  it("go under their album and upload's IDs", () => {
    const key = uploadedOriginalKey({
      albumId: 'a1',
      uploadId: 'u1',
      fileName: 'IMG_0001.HEIC',
    });
    assert.equal(key, '.uploads/a1/u1/IMG_0001.HEIC');
  });

  it('go under `library` without an album', () => {
    const key = uploadedOriginalKey({
      albumId: null,
      uploadId: 'u1',
      fileName: 'IMG_0001.HEIC',
    });
    assert.equal(key, '.uploads/library/u1/IMG_0001.HEIC');
  });

  it('download as their own file name', () => {
    assert.equal(
      attachmentDisposition('Bo’s "pic".HEIC'),
      `attachment; filename="Bo_s _pic_.HEIC"; filename*=UTF-8''Bo%E2%80%99s%20%22pic%22.HEIC`,
    );
  });
});
