// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type {
  StartedUpload,
  StartUploadBody,
} from '@libs/photos-library-contracts';

import {
  type ByteRange,
  crc64nvme,
  HttpError,
  isUploadable,
  livePhotoCandidates,
  type UploadEntry,
  UploadQueue,
  type UploadPlatform,
  type UploadsApi,
} from './upload-queue';

/** A file the fake platform knows only by its description (and its Live Photo ID). */
type FakeFile = {
  name: string;
  size: number;
  lastModified?: number;
  contentId?: string;
  /** A Live Photo's video, picked with it. */
  motion?: FakeFile;
  /** The date in it, for an XMP sidecar. */
  takenAt?: number;
};

const MiB = 1024 ** 2;
const ALBUM = { id: 'album-1', title: 'Trip' };

describe('isUploadable', () => {
  it('goes by the extension, whatever its case', () => {
    assert.equal(isUploadable('scan.BMP'), true);
    assert.equal(isUploadable('IMG_1.heic'), true);
    assert.equal(isUploadable('notes.txt'), false);
    assert.equal(isUploadable('.bmp'), false);
  });
});

type FakePlatform = UploadPlatform<FakeFile> & {
  puts: { url: string; range: ByteRange; headers: Record<string, string> }[];
  putResult: (url: string) => Promise<{ etag: string | null }>;
};

/** A platform whose checksums name their range, and whose PUTs answer `putResult`. */
function fakePlatform(): FakePlatform {
  const platform: FakePlatform = {
    puts: [],
    putResult: (url) => Promise.resolve({ etag: `"etag ${url}"` }),
    describe: ({ name, size, lastModified, motion }) => ({
      name,
      size,
      lastModified,
      motion,
    }),
    checksum: (_file, { start, end }) => Promise.resolve(`crc ${start}-${end}`),
    put: (url, _file, range, headers, onProgress) => {
      platform.puts.push({ url, range, headers });
      onProgress(range.end - range.start);
      return platform.putResult(url);
    },
    isHidden: () => false,
    whenVisible: () => Promise.resolve(),
  };
  return platform;
}

/** `StartedUpload` as `start` answers it, before the fake gives it an ID. */
type Started = StartedUpload extends infer S
  ? S extends StartedUpload
    ? Omit<S, 'uploadId'>
    : never
  : never;

/** The service's uploads routes, answering `started` to every start. */
function fakeApi(started: Started) {
  const calls: {
    start: StartUploadBody[];
    signParts: { partNumber: number; checksumCrc64nvme: string }[][];
    complete: string[];
    abort: { uploadId: string; s3UploadId?: string }[];
  } = { start: [], signParts: [], complete: [], abort: [] };
  let uploads = 0;
  const api: UploadsApi = {
    start: (body) => {
      calls.start.push(body);
      const motion =
        body.motion && started.mode !== 'duplicate'
          ? {
              motion: {
                url: 'https://s3/motion',
                headers: { 'x-motion': '1' },
              },
            }
          : {};
      return Promise.resolve({
        ...started,
        ...motion,
        uploadId: `upload-${++uploads}`,
      });
    },
    signParts: (_uploadId, { parts }) => {
      calls.signParts.push(parts);
      return Promise.resolve({
        parts: parts.map(({ partNumber }) => ({
          partNumber,
          url: `https://s3/part-${partNumber}`,
          headers: { 'x-part': String(partNumber) },
        })),
        completeUrl: 'https://s3/complete',
      });
    },
    complete: (uploadId) => {
      calls.complete.push(uploadId);
      return Promise.resolve();
    },
    abort: (uploadId, s3UploadId) => {
      calls.abort.push({ uploadId, s3UploadId });
      return Promise.resolve({ abortUrl: null });
    },
  };
  return { api, calls };
}

/** Resolves once the queue's entries have all settled (none queued or uploading). */
function settled<F>(queue: UploadQueue<F>): Promise<readonly UploadEntry<F>[]> {
  return new Promise((resolve) => {
    const check = () => {
      const entries = queue.getSnapshot();
      if (
        entries.every((e) => e.phase !== 'queued' && e.phase !== 'uploading')
      ) {
        unsubscribe();
        resolve(entries);
      }
    };
    const unsubscribe = queue.subscribe(check);
    check();
  });
}

describe('UploadQueue', () => {
  const savedFetch = globalThis.fetch;
  let requests: { url: string; method: string; body: string }[];

  beforeEach(() => {
    requests = [];
    // Storage's multipart create and complete, which the queue POSTs to itself.
    globalThis.fetch = (input, init) => {
      const url = String(input);
      requests.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : '',
      });
      const body = url.includes('create')
        ? '<InitiateMultipartUploadResult><UploadId>s3-1</UploadId></InitiateMultipartUploadResult>'
        : '<CompleteMultipartUploadResult></CompleteMultipartUploadResult>';
      return Promise.resolve(new Response(body));
    };
  });
  afterEach(() => {
    globalThis.fetch = savedFetch;
  });

  it('sends a small file in one PUT signed with its checksum, and completes it', async () => {
    const platform = fakePlatform();
    const { api, calls } = fakeApi({
      mode: 'single',
      url: 'https://s3/single',
      headers: { 'x-amz-checksum-crc64nvme': 'signed' },
    });
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [{ name: 'IMG_1.HEIC', size: 1000, lastModified: 42 }]);

    const [entry] = await settled(queue);
    assert.equal(entry?.phase, 'uploaded');
    assert.equal(entry?.loaded, 1000);
    assert.deepEqual(calls.start, [
      {
        albumId: 'album-1',
        fileName: 'IMG_1.HEIC',
        sizeBytes: 1000,
        lastModified: 42,
        checksumCrc64nvme: 'crc 0-1000',
      },
    ]);
    assert.deepEqual(platform.puts, [
      {
        url: 'https://s3/single',
        range: { start: 0, end: 1000 },
        headers: { 'x-amz-checksum-crc64nvme': 'signed' },
      },
    ]);
    assert.deepEqual(calls.complete, ['upload-1']);
  });

  it('sends a big file in parts, each signed with its own checksum, and completes it with their ETags', async () => {
    const platform = fakePlatform();
    const size = 70 * MiB;
    const { api, calls } = fakeApi({
      mode: 'multipart',
      partSize: 32 * MiB,
      partCount: 3,
      createUrl: 'https://s3/create',
      createHeaders: {},
    });
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [{ name: 'clip.mov', size }]);

    const [entry] = await settled(queue);
    assert.equal(entry?.phase, 'uploaded');
    assert.equal(calls.start[0]?.checksumCrc64nvme, undefined);
    assert.deepEqual(calls.signParts, [
      [
        { partNumber: 1, checksumCrc64nvme: `crc 0-${32 * MiB}` },
        { partNumber: 2, checksumCrc64nvme: `crc ${32 * MiB}-${64 * MiB}` },
        { partNumber: 3, checksumCrc64nvme: `crc ${64 * MiB}-${size}` },
      ],
    ]);
    assert.deepEqual(
      platform.puts
        .map(({ url, range }) => ({ url, range }))
        .sort((a, b) => a.range.start - b.range.start),
      [
        { url: 'https://s3/part-1', range: { start: 0, end: 32 * MiB } },
        { url: 'https://s3/part-2', range: { start: 32 * MiB, end: 64 * MiB } },
        { url: 'https://s3/part-3', range: { start: 64 * MiB, end: size } },
      ],
    );
    assert.deepEqual(
      requests.map(({ url, method }) => `${method} ${url}`),
      ['POST https://s3/create', 'POST https://s3/complete'],
    );
    assert.equal(
      requests[1]?.body,
      '<CompleteMultipartUpload>' +
        [1, 2, 3]
          .map(
            (n) =>
              `<Part><PartNumber>${n}</PartNumber><ETag>&quot;etag https://s3/part-${n}&quot;</ETag></Part>`,
          )
          .join('') +
        '</CompleteMultipartUpload>',
    );
    assert.deepEqual(calls.complete, ['upload-1']);
    assert.equal(entry?.loaded, size);
  });

  it("doesn't send or complete a file the album already has", async () => {
    const platform = fakePlatform();
    const { api, calls } = fakeApi({
      mode: 'duplicate',
      duplicateOf: 'item-1',
    });
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [{ name: 'IMG_1.HEIC', size: 1000 }]);

    const [entry] = await settled(queue);
    assert.equal(entry?.phase, 'uploaded');
    assert.equal(entry?.uploadId, 'upload-1');
    assert.equal(entry?.loaded, 1000);
    assert.equal(calls.start[0]?.checksumCrc64nvme, 'crc 0-1000');
    assert.deepEqual(platform.puts, []);
    assert.deepEqual(calls.complete, []);
    assert.deepEqual(calls.abort, []);
  });

  it("fails files the album doesn't take without starting them", async () => {
    const { api, calls } = fakeApi({ mode: 'single', url: 'u', headers: {} });
    const queue = new UploadQueue(api, fakePlatform());
    queue.add(ALBUM, [
      { name: 'notes.txt', size: 10 },
      { name: 'empty.jpg', size: 0 },
    ]);

    const entries = await settled(queue);
    assert.deepEqual(
      entries.map(({ phase, error }) => ({ phase, error })),
      [
        { phase: 'failed', error: 'Not a supported photo or video' },
        { phase: 'failed', error: 'The file is empty' },
      ],
    );
    assert.equal(calls.start.length, 0);
  });

  it('aborts the upload when storage refuses it', async () => {
    const platform = fakePlatform();
    platform.putResult = () => Promise.reject(new HttpError(400));
    const { api, calls } = fakeApi({ mode: 'single', url: 'u', headers: {} });
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [{ name: 'a.jpg', size: 10 }]);

    const [entry] = await settled(queue);
    assert.equal(entry?.phase, 'failed');
    assert.equal(entry?.error, 'Upload failed (400)');
    assert.equal(calls.complete.length, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls.abort, [
      { uploadId: 'upload-1', s3UploadId: undefined },
    ]);
  });

  it('cancels a file while it sends', async () => {
    const platform = fakePlatform();
    let sending!: () => void;
    const started = new Promise<void>((resolve) => {
      sending = resolve;
    });
    platform.put = (_url, _file, _range, _headers, _onProgress, signal) => {
      sending();
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      );
    };
    const { api, calls } = fakeApi({ mode: 'single', url: 'u', headers: {} });
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [{ name: 'a.jpg', size: 10 }]);
    await started;
    const key = queue.getSnapshot()[0]?.key ?? '';
    queue.cancel(key);

    const [entry] = await settled(queue);
    assert.equal(entry?.phase, 'canceled');
    assert.equal(calls.complete.length, 0);
  });
});

describe('Live Photos', () => {
  /** A platform that reads each file's `contentId`. */
  function livePlatform(): FakePlatform {
    const platform = fakePlatform();
    platform.contentIdentifier = (file) => Promise.resolve(file.contentId);
    return platform;
  }
  const single: Started = {
    mode: 'single',
    url: 'https://s3/single',
    headers: {},
  };

  it('sends a still and its video as one upload when their IDs match', async () => {
    const platform = livePlatform();
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [
      { name: 'IMG_0128.HEIC', size: 1000, contentId: 'live-1' },
      { name: 'IMG_0128.MOV', size: 300, contentId: 'live-1' },
    ]);

    const entries = await settled(queue);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.phase, 'uploaded');
    assert.equal(entries[0]?.size, 1300);
    assert.equal(entries[0]?.loaded, 1300);
    assert.deepEqual(calls.start, [
      {
        albumId: ALBUM.id,
        fileName: 'IMG_0128.HEIC',
        sizeBytes: 1000,
        lastModified: undefined,
        checksumCrc64nvme: 'crc 0-1000',
        motion: {
          fileName: 'IMG_0128.MOV',
          sizeBytes: 300,
          checksumCrc64nvme: 'crc 0-300',
        },
      },
    ]);
    assert.deepEqual(
      platform.puts.map(({ url, range }) => [url, range.end]),
      [
        ['https://s3/motion', 300],
        ['https://s3/single', 1000],
      ],
    );
    assert.deepEqual(calls.complete, ['upload-1']);
  });

  it("sends a still and a video of the same name as two files when their IDs don't match", async () => {
    for (const ids of [
      ['live-1', 'live-2'],
      ['live-1', undefined],
      [undefined, undefined],
    ]) {
      const { api, calls } = fakeApi(single);
      const queue = new UploadQueue(api, livePlatform());
      queue.add(ALBUM, [
        { name: 'IMG_1.jpg', size: 1000, contentId: ids[0] },
        { name: 'IMG_1.mov', size: 300, contentId: ids[1] },
      ]);

      const entries = await settled(queue);
      assert.deepEqual(
        entries.map(({ name, size, phase, motion }) => ({
          name,
          size,
          phase,
          motion,
        })),
        [
          {
            name: 'IMG_1.jpg',
            size: 1000,
            phase: 'uploaded',
            motion: undefined,
          },
          {
            name: 'IMG_1.mov',
            size: 300,
            phase: 'uploaded',
            motion: undefined,
          },
        ],
        String(ids),
      );
      assert.equal(calls.start.length, 2);
      assert.ok(calls.start.every((body) => body.motion === undefined));
    }
  });

  it("doesn't send the video on its own when the pair is canceled while its IDs are read", async () => {
    const platform = livePlatform();
    let release!: () => void;
    const reading = new Promise<void>((resolve) => {
      release = resolve;
    });
    platform.contentIdentifier = async (file) => {
      await reading;
      // They don't match, so the pair would be split.
      return file.name;
    };
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [
      { name: 'IMG_1.HEIC', size: 1000 },
      { name: 'IMG_1.MOV', size: 300 },
    ]);
    queue.cancel(queue.getSnapshot()[0]?.key ?? '');
    release();

    const entries = await settled(queue);
    assert.deepEqual(
      entries.map(({ name, phase }) => ({ name, phase })),
      [{ name: 'IMG_1.HEIC', phase: 'canceled' }],
    );
    assert.equal(calls.start.length, 0);
  });

  it('keeps picked videos with their stills, whatever else has their name', async () => {
    const platform = livePlatform();
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [
      {
        name: 'IMG_1.HEIC',
        size: 1000,
        contentId: 'live-1',
        motion: { name: 'IMG_1.MOV', size: 300, contentId: 'live-1' },
      },
      {
        name: 'IMG_1.HEIC',
        size: 2000,
        contentId: 'live-2',
        motion: { name: 'IMG_1.MOV', size: 400, contentId: 'live-2' },
      },
      { name: 'IMG_1.MOV', size: 500 },
    ]);

    const entries = await settled(queue);
    assert.deepEqual(
      entries.map(({ size, loaded, phase }) => [size, loaded, phase]),
      [
        [1300, 1300, 'uploaded'],
        [2400, 2400, 'uploaded'],
        [500, 500, 'uploaded'],
      ],
    );
    assert.deepEqual(
      calls.start
        .map((body) => [body.sizeBytes, body.motion?.sizeBytes])
        .sort(([a = 0], [b = 0]) => a - b),
      [
        [500, undefined],
        [1000, 300],
        [2000, 400],
      ],
    );
  });

  it("sends only the still when its picked video can't go with it", async () => {
    for (const [name, motion] of [
      ['IMG_1.HEIC', { name: 'IMG_1.MOV', size: 300, contentId: 'live-2' }],
      ['IMG_1.HEIC', { name: 'IMG_1.MOV', size: 300 }],
      [
        'IMG_1.HEIC',
        { name: 'IMG_1.MOV', size: 32 * MiB + 1, contentId: 'live-1' },
      ],
      ['IMG_1.HEIC', { name: 'IMG_1.MOV', size: 0, contentId: 'live-1' }],
      ['IMG_1.HEIC', { name: 'IMG_1.MP4', size: 300, contentId: 'live-1' }],
      ['IMG_1.PNG', { name: 'IMG_1.MOV', size: 300, contentId: 'live-1' }],
    ] satisfies [string, FakeFile][]) {
      const { api, calls } = fakeApi(single);
      const queue = new UploadQueue(api, livePlatform());
      queue.add(ALBUM, [{ name, size: 1000, contentId: 'live-1', motion }]);

      const entries = await settled(queue);
      const message = JSON.stringify([name, motion]);
      assert.deepEqual(
        entries.map((e) => [e.name, e.size, e.loaded, e.phase, e.motion]),
        [[name, 1000, 1000, 'uploaded', undefined]],
        message,
      );
      assert.equal(calls.start.length, 1, message);
      assert.equal(calls.start[0]?.motion, undefined, message);
    }
  });

  it("doesn't pair on a platform that can't read IDs", async () => {
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, fakePlatform());
    queue.add(ALBUM, [
      { name: 'IMG_1.HEIC', size: 1000, contentId: 'live-1' },
      { name: 'IMG_1.MOV', size: 300, contentId: 'live-1' },
    ]);

    assert.equal((await settled(queue)).length, 2);
    assert.ok(calls.start.every((body) => body.motion === undefined));
  });
});

describe('livePhotoCandidates', () => {
  it('pairs a still with the one MOV of the same name, ignoring case', () => {
    const pairs = livePhotoCandidates([
      { name: 'IMG_1.HEIC', size: 1 },
      { name: 'img_2.jpeg', size: 1 },
      { name: 'IMG_1.mov', size: 1 },
      { name: 'IMG_2.MOV', size: 1 },
      { name: 'IMG_3.HEIC', size: 1 },
    ]);
    assert.deepEqual(
      [...pairs],
      [
        [0, 2],
        [1, 3],
      ],
    );
  });

  it("leaves out MP4s, PNGs, empty or too-big videos, and names it can't tell apart", () => {
    const pairs = livePhotoCandidates([
      { name: 'A.HEIC', size: 1 },
      { name: 'A.mp4', size: 1 },
      { name: 'B.png', size: 1 },
      { name: 'B.mov', size: 1 },
      { name: 'C.jpg', size: 1 },
      { name: 'C.mov', size: 0 },
      { name: 'D.jpg', size: 1 },
      { name: 'D.mov', size: 64 * MiB },
      { name: 'E.jpg', size: 1 },
      { name: 'E.heic', size: 1 },
      { name: 'E.mov', size: 1 },
    ]);
    assert.deepEqual([...pairs], []);
  });
});

describe('crc64nvme', () => {
  it('matches the check value, read a chunk at a time', async () => {
    const bytes = new TextEncoder().encode('123456789');
    const reads: [number, number][] = [];
    const checksum = await crc64nvme(
      bytes.length,
      (start, end) => {
        reads.push([start, end]);
        return Promise.resolve(bytes.subarray(start, end));
      },
      new AbortController().signal,
    );
    // CRC-64/NVME's check value, 0xAE8B14860A799888, big-endian and base64.
    assert.equal(checksum, 'rosUhgp5mIg=');
    assert.deepEqual(reads, [[0, 9]]);
  });
});

describe('XMP sidecars', () => {
  const single: Started = {
    mode: 'single',
    url: 'https://s3/single',
    headers: {},
  };
  function sidecarPlatform(): FakePlatform {
    const platform = fakePlatform();
    platform.sidecars = {
      is: (name) => name.endsWith('.xmp'),
      takenAt: (file) =>
        file.takenAt === undefined
          ? Promise.reject(new Error('unreadable'))
          : Promise.resolve(file.takenAt),
    };
    return platform;
  }
  /** By name: files are sent at once, so they start in any order. */
  const dates = (starts: StartUploadBody[]) =>
    starts
      .map(({ fileName, sidecarTakenAt }) => [fileName, sidecarTakenAt])
      .sort(([a], [b]) => String(a).localeCompare(String(b)));

  it("sends a file with its sidecar's date, and not the sidecar", async () => {
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, sidecarPlatform());
    queue.add(ALBUM, [
      { name: 'IMG_1.xmp', size: 300, takenAt: 42 },
      { name: 'IMG_1.JPG', size: 1000 },
      { name: 'IMG_2.JPG', size: 1000 },
    ]);

    const entries = await settled(queue);
    assert.deepEqual(
      entries.map(({ name, phase, size }) => ({ name, phase, size })),
      [
        { name: 'IMG_1.JPG', phase: 'uploaded', size: 1000 },
        { name: 'IMG_2.JPG', phase: 'uploaded', size: 1000 },
      ],
    );
    assert.deepEqual(dates(calls.start), [
      ['IMG_1.JPG', 42],
      ['IMG_2.JPG', undefined],
    ]);
  });

  it("goes with a Live Photo's still", async () => {
    const platform = sidecarPlatform();
    platform.contentIdentifier = (file) => Promise.resolve(file.contentId);
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [
      { name: 'IMG_1.HEIC', size: 1000, contentId: 'live-1' },
      { name: 'IMG_1.MOV', size: 300, contentId: 'live-1' },
      { name: 'IMG_1.xmp', size: 300, takenAt: 42 },
    ]);

    assert.equal((await settled(queue)).length, 1);
    assert.deepEqual(dates(calls.start), [['IMG_1.HEIC', 42]]);
    assert.equal(calls.start[0]?.motion?.fileName, 'IMG_1.MOV');
  });

  it("goes with neither half of a pair that isn't a Live Photo", async () => {
    const platform = sidecarPlatform();
    platform.contentIdentifier = (file) => Promise.resolve(file.contentId);
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, platform);
    queue.add(ALBUM, [
      { name: 'IMG_1.JPG', size: 1000 },
      { name: 'IMG_1.MOV', size: 300 },
      { name: 'IMG_1.xmp', size: 200, takenAt: 42 },
    ]);

    const entries = await settled(queue);
    assert.deepEqual(
      entries.map(({ name, phase, size }) => ({ name, phase, size })),
      [
        { name: 'IMG_1.JPG', phase: 'uploaded', size: 1000 },
        { name: 'IMG_1.MOV', phase: 'uploaded', size: 300 },
        { name: 'IMG_1.xmp', phase: 'failed', size: 200 },
      ],
    );
    assert.deepEqual(dates(calls.start), [
      ['IMG_1.JPG', undefined],
      ['IMG_1.MOV', undefined],
    ]);
  });

  it('takes a sidecar with the full name of its file', async () => {
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, sidecarPlatform());
    queue.add(ALBUM, [
      { name: 'IMG_1.JPG', size: 1000 },
      { name: 'IMG_1.PNG', size: 1000 },
      { name: 'img_1.jpg.xmp', size: 200, takenAt: 1 },
      { name: 'IMG_1.PNG.xmp', size: 200, takenAt: 2 },
    ]);

    assert.equal((await settled(queue)).length, 2);
    assert.deepEqual(dates(calls.start), [
      ['IMG_1.JPG', 1],
      ['IMG_1.PNG', 2],
    ]);
  });

  it('prefers the full name, and takes neither of two alike', async () => {
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, sidecarPlatform());
    queue.add(ALBUM, [
      { name: 'IMG_1.JPG', size: 1000 },
      { name: 'IMG_1.JPG.xmp', size: 200, takenAt: 1 },
      { name: 'IMG_1.xmp', size: 200, takenAt: 2 },
      { name: 'IMG_2.JPG', size: 1000 },
      { name: 'IMG_2.xmp', size: 200, takenAt: 3 },
      { name: 'img_2.xmp', size: 200, takenAt: 4 },
    ]);

    const entries = await settled(queue);
    assert.deepEqual(
      entries.filter(({ error }) => error).map(({ name }) => name),
      ['IMG_1.xmp', 'IMG_2.xmp', 'img_2.xmp'],
    );
    assert.deepEqual(dates(calls.start), [
      ['IMG_1.JPG', 1],
      ['IMG_2.JPG', undefined],
    ]);
  });

  it('keeps full names with their halves, paired or not', async () => {
    const files = (videoId: string) => [
      { name: 'IMG_1.HEIC', size: 1000, contentId: 'live-1' },
      { name: 'IMG_1.MOV', size: 300, contentId: videoId },
      { name: 'IMG_1.HEIC.xmp', size: 200, takenAt: 1 },
      { name: 'IMG_1.MOV.xmp', size: 200, takenAt: 2 },
    ];
    const send = async (picked: FakeFile[]) => {
      const platform = sidecarPlatform();
      platform.contentIdentifier = (file) => Promise.resolve(file.contentId);
      const { api, calls } = fakeApi(single);
      const queue = new UploadQueue(api, platform);
      queue.add(ALBUM, picked);
      const entries = await settled(queue);
      assert.ok(entries.every(({ phase }) => phase === 'uploaded'));
      return dates(calls.start);
    };

    assert.deepEqual(await send(files('live-1')), [['IMG_1.HEIC', 1]]);
    assert.deepEqual(await send(files('live-2')), [
      ['IMG_1.HEIC', 1],
      ['IMG_1.MOV', 2],
    ]);
    // A Live Photo with only its video's.
    const videoOnly = files('live-1').filter(
      ({ name }) => name !== 'IMG_1.HEIC.xmp',
    );
    assert.deepEqual(await send(videoOnly), [['IMG_1.HEIC', 2]]);
  });

  it("sends the file anyway when its sidecar can't be read", async () => {
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, sidecarPlatform());
    queue.add(ALBUM, [
      { name: 'IMG_1.JPG', size: 1000 },
      { name: 'IMG_1.xmp', size: 300 },
    ]);

    const [entry] = await settled(queue);
    assert.equal(entry?.phase, 'uploaded');
    assert.deepEqual(dates(calls.start), [['IMG_1.JPG', undefined]]);
  });

  it("doesn't guess which file a sidecar is about", async () => {
    const { api, calls } = fakeApi(single);
    const queue = new UploadQueue(api, sidecarPlatform());
    queue.add(ALBUM, [
      { name: 'IMG_1.JPG', size: 1000 },
      { name: 'IMG_1.PNG', size: 1000 },
      { name: 'IMG_1.xmp', size: 300, takenAt: 42 },
      { name: 'IMG_9.xmp', size: 300, takenAt: 42 },
    ]);

    const entries = await settled(queue);
    assert.deepEqual(
      entries.flatMap(({ name, error }) => (error ? [[name, error]] : [])),
      [
        ['IMG_1.xmp', 'No single photo or video with this name'],
        ['IMG_9.xmp', 'No single photo or video with this name'],
      ],
    );
    assert.deepEqual(dates(calls.start), [
      ['IMG_1.JPG', undefined],
      ['IMG_1.PNG', undefined],
    ]);
  });
});
