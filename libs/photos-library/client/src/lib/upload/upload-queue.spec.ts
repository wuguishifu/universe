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
  type UploadEntry,
  UploadQueue,
  type UploadPlatform,
  type UploadsApi,
} from './upload-queue';

/** A file the fake platform knows only by its description. */
type FakeFile = { name: string; size: number; lastModified?: number };

const MiB = 1024 ** 2;
const ALBUM = { id: 'album-1', title: 'Trip' };

type FakePlatform = UploadPlatform<FakeFile> & {
  puts: { url: string; range: ByteRange; headers: Record<string, string> }[];
  putResult: (url: string) => Promise<{ etag: string | null }>;
};

/** A platform whose checksums name their range, and whose PUTs answer `putResult`. */
function fakePlatform(): FakePlatform {
  const platform: FakePlatform = {
    puts: [],
    putResult: (url) => Promise.resolve({ etag: `"etag ${url}"` }),
    describe: (file) => file,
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
      return Promise.resolve({ ...started, uploadId: `upload-${++uploads}` });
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
        { phase: 'failed', error: 'Not a photo or video the album takes' },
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
