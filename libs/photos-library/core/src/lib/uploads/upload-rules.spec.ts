// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  cleanFileName,
  isCrc64nvme,
  MULTIPART_THRESHOLD_BYTES,
  PART_BYTES,
  partBytes,
  partCountFor,
  uploadFormat,
} from './upload-rules.ts';
import { encodeKey, presignUpload, signUrl } from './upload-signing.ts';

/** CRC64NVME of "hello", base64. */
const CRC = 'M3eFcAZSQlc=';

const STORAGE = {
  endpoint: 'https://s3-public.example.dev',
  region: 'garage',
  accessKeyId: 'GKexample',
  secretAccessKey: 'secret',
  bucket: 'album-incoming',
};

describe('uploadFormat', () => {
  it('goes by the extension, whatever its case', () => {
    assert.deepEqual(uploadFormat('IMG_5974.HEIC'), {
      kind: 'photo',
      contentType: 'image/heic',
    });
    assert.deepEqual(uploadFormat('scan.BMP'), {
      kind: 'photo',
      contentType: 'image/bmp',
    });
    assert.deepEqual(uploadFormat('clip.Mov'), {
      kind: 'video',
      contentType: 'video/quicktime',
    });
  });

  it("refuses what the album doesn't show", () => {
    assert.equal(uploadFormat('notes.txt'), undefined);
    assert.equal(uploadFormat('IMG_5974'), undefined);
    assert.equal(uploadFormat('.jpg'), undefined);
  });
});

describe('cleanFileName', () => {
  it('never cuts an emoji in half', () => {
    const name = cleanFileName(`${'a'.repeat(195)}😀😀😀.jpg`);
    assert.equal(name, `${'a'.repeat(195)}.jpg`);
    assert.doesNotThrow(() => encodeURIComponent(name ?? ''));
    const longer = cleanFileName(`${'a'.repeat(194)}😀😀😀.jpg`);
    assert.equal(longer, `${'a'.repeat(194)}😀.jpg`);
  });

  it('drops lone surrogates', () => {
    assert.equal(cleanFileName('a\uD83Db\uDE00c.jpg'), 'abc.jpg');
  });

  it('keeps ordinary names', () => {
    assert.equal(cleanFileName('IMG_5974 (1).HEIC'), 'IMG_5974 (1).HEIC');
  });

  it('drops paths, control characters and leading dots', () => {
    assert.equal(cleanFileName('a/b\\c/IMG_1.JPG'), 'IMG_1.JPG');
    assert.equal(cleanFileName('IMG\u0000_1\n.JPG'), 'IMG_1.JPG');
    assert.equal(cleanFileName('..hidden.jpg'), 'hidden.jpg');
    assert.equal(cleanFileName(' ../ '), null);
  });

  it('shortens long names but keeps their extension', () => {
    const cleaned = cleanFileName(`${'x'.repeat(300)}.HEIC`);
    assert.equal(cleaned?.length, 200);
    assert.ok(cleaned?.endsWith('x.HEIC'));
  });
});

describe('part layout', () => {
  it('uses one PUT up to the threshold', () => {
    assert.equal(partCountFor(1), null);
    assert.equal(partCountFor(MULTIPART_THRESHOLD_BYTES), null);
  });

  it('splits bigger files into full parts and a remainder', () => {
    const size = MULTIPART_THRESHOLD_BYTES + 1;
    const count = partCountFor(size);
    assert.equal(count, Math.ceil(size / PART_BYTES));
    let total = 0;
    for (let n = 1; n <= (count ?? 0); n++) total += partBytes(size, n);
    assert.equal(total, size);
    assert.equal(partBytes(size, 1), PART_BYTES);
    assert.equal(
      partBytes(size, count ?? 0),
      size - PART_BYTES * ((count ?? 0) - 1),
    );
  });
});

describe('presignUpload', () => {
  const now = Date.UTC(2026, 10, 28, 12);
  const presign = (request: Parameters<typeof presignUpload>[2]) =>
    presignUpload(STORAGE, 'abc', request, now);
  const sign = (request: Parameters<typeof presignUpload>[2]) =>
    presign(request).then(({ url }) => new URL(url));

  it('signs a PUT with its Content-Type, Content-Length and checksum', async () => {
    const { url: raw, headers } = await presign({
      kind: 'put',
      contentType: 'image/heic',
      sizeBytes: 123,
      checksumCrc64nvme: CRC,
    });
    const url = new URL(raw);
    assert.equal(url.pathname, '/album-incoming/abc');
    assert.equal(
      url.searchParams.get('X-Amz-SignedHeaders'),
      'content-length;content-type;host;x-amz-checksum-crc64nvme',
    );
    assert.equal(url.searchParams.get('X-Amz-Date'), '20261128T120000Z');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '3600');
    // The browser sends these; it sets Content-Length itself.
    assert.deepEqual(headers, {
      'content-type': 'image/heic',
      'x-amz-checksum-crc64nvme': CRC,
    });
  });

  it("signs a part with its number, the upload's ID and its checksum", async () => {
    const { url: raw, headers } = await presign({
      kind: 'part',
      uploadId: 'up/1+2',
      partNumber: 3,
      sizeBytes: 5,
      checksumCrc64nvme: CRC,
    });
    const url = new URL(raw);
    assert.equal(url.searchParams.get('partNumber'), '3');
    assert.equal(url.searchParams.get('uploadId'), 'up/1+2');
    assert.equal(
      url.searchParams.get('X-Amz-SignedHeaders'),
      'content-length;host;x-amz-checksum-crc64nvme',
    );
    assert.deepEqual(headers, { 'x-amz-checksum-crc64nvme': CRC });
  });

  it('creates a multipart upload as a full-object CRC64NVME one', async () => {
    const { url: raw, headers } = await presign({
      kind: 'create',
      contentType: 'video/mp4',
    });
    const create = new URL(raw);
    assert.ok(create.searchParams.has('uploads'));
    assert.equal(
      create.searchParams.get('X-Amz-SignedHeaders'),
      'content-type;host;x-amz-checksum-algorithm;x-amz-checksum-type',
    );
    assert.deepEqual(headers, {
      'content-type': 'video/mp4',
      'x-amz-checksum-algorithm': 'CRC64NVME',
      'x-amz-checksum-type': 'FULL_OBJECT',
    });
  });

  it('signs completing and aborting a multipart upload', async () => {
    for (const kind of ['complete', 'abort'] as const) {
      const url = await sign({ kind, uploadId: 'up1' });
      assert.equal(url.searchParams.get('uploadId'), 'up1');
      assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host');
    }
  });

  it('signs each method differently', async () => {
    const signatures = await Promise.all(
      [
        sign({ kind: 'complete', uploadId: 'up1' }),
        sign({ kind: 'abort', uploadId: 'up1' }),
      ].map(async (url) => (await url).searchParams.get('X-Amz-Signature')),
    );
    assert.notEqual(signatures[0], signatures[1]);
  });

  it('signs differently for a different size', async () => {
    const [a, b] = await Promise.all(
      [1, 2].map((sizeBytes) =>
        sign({
          kind: 'part',
          uploadId: 'up1',
          partNumber: 1,
          sizeBytes,
          checksumCrc64nvme: CRC,
        }),
      ),
    );
    assert.notEqual(
      a?.searchParams.get('X-Amz-Signature'),
      b?.searchParams.get('X-Amz-Signature'),
    );
  });
});

describe('isCrc64nvme', () => {
  it('takes 8 bytes of base64', () => {
    assert.ok(isCrc64nvme(CRC));
    assert.ok(isCrc64nvme(Buffer.alloc(8).toString('base64')));
  });

  it('refuses anything else', () => {
    assert.equal(isCrc64nvme(''), false);
    assert.equal(isCrc64nvme(Buffer.alloc(4).toString('base64')), false);
    assert.equal(isCrc64nvme(Buffer.alloc(9).toString('base64')), false);
    assert.equal(isCrc64nvme('M3eFcAZSQlc'), false);
    assert.equal(isCrc64nvme('M3eFcAZSQlc=\n'), false);
  });

  it('matches what the browser computes', async () => {
    const { Crc64Nvme } = await import('@aws-sdk/checksums/crc');
    const crc = new Crc64Nvme();
    crc.update(new TextEncoder().encode('hello'));
    assert.equal(Buffer.from(await crc.digest()).toString('base64'), CRC);
  });
});

describe('signUrl', () => {
  it("matches AWS's presigned URL example", async () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
    const url = await signUrl(
      new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      {
        region: 'us-east-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        datetime: '20130524T000000Z',
        expiresSeconds: 86400,
      },
    );
    assert.equal(
      new URL(url).searchParams.get('X-Amz-Signature'),
      'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });
});

describe('encodeKey', () => {
  it('keeps slashes and encodes everything S3 does', () => {
    assert.equal(encodeKey("a b/c!d/e'f*g"), 'a%20b/c%21d/e%27f%2Ag');
    assert.equal(encodeKey('ünï/ok.jpg'), '%C3%BCn%C3%AF/ok.jpg');
  });
});
