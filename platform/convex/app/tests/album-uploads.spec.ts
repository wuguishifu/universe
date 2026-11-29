// Run with `nx test convex-app` (see album.spec.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  cleanFileName,
  MULTIPART_THRESHOLD_BYTES,
  PART_BYTES,
  partBytes,
  partCountFor,
  uploadFormat,
} from '../convex/album/uploadRules.ts';
import {
  completeMultipartBody,
  presignUpload,
  xmlValue,
} from '../convex/album/uploadStorage.ts';

const STORAGE = {
  endpoint: 'https://s3-public.example.dev',
  apiEndpoint: 'http://garage:3900',
  region: 'garage',
  accessKeyId: 'GKexample',
  secretAccessKey: 'secret',
  bucket: 'janktm-album-incoming',
};

describe('uploadFormat', () => {
  it('goes by the extension, whatever its case', () => {
    assert.deepEqual(uploadFormat('IMG_5974.HEIC'), {
      kind: 'photo',
      contentType: 'image/heic',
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

  it('signs a PUT with its Content-Type and Content-Length', async () => {
    const url = new URL(
      await presignUpload(STORAGE, {
        key: 'abc',
        headers: { 'content-type': 'image/heic', 'content-length': '123' },
        now,
      }),
    );
    assert.equal(url.pathname, '/janktm-album-incoming/abc');
    assert.equal(
      url.searchParams.get('X-Amz-SignedHeaders'),
      'content-length;content-type;host',
    );
    assert.equal(url.searchParams.get('X-Amz-Date'), '20261128T120000Z');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '3600');
  });

  it("signs a part with its number and the upload's ID", async () => {
    const url = new URL(
      await presignUpload(STORAGE, {
        key: 'abc',
        headers: { 'content-length': '5' },
        part: { uploadId: 'up/1+2', partNumber: 3 },
        now,
      }),
    );
    assert.equal(url.searchParams.get('partNumber'), '3');
    assert.equal(url.searchParams.get('uploadId'), 'up/1+2');
    assert.equal(
      url.searchParams.get('X-Amz-SignedHeaders'),
      'content-length;host',
    );
  });

  it('signs differently for a different size', async () => {
    const sign = (length: string) =>
      presignUpload(STORAGE, {
        key: 'abc',
        headers: { 'content-length': length },
        now,
      });
    const [a, b] = await Promise.all([sign('1'), sign('2')]);
    assert.notEqual(
      new URL(a).searchParams.get('X-Amz-Signature'),
      new URL(b).searchParams.get('X-Amz-Signature'),
    );
  });
});

describe('multipart XML', () => {
  it('lists parts in order, with their quoted ETags escaped', () => {
    assert.equal(
      completeMultipartBody([
        { partNumber: 2, etag: '"b"' },
        { partNumber: 1, etag: '"a"' },
      ]),
      '<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>&quot;a&quot;</ETag></Part><Part><PartNumber>2</PartNumber><ETag>&quot;b&quot;</ETag></Part></CompleteMultipartUpload>',
    );
  });

  it('reads a value', () => {
    assert.equal(
      xmlValue(
        '<InitiateMultipartUploadResult><UploadId>xyz</UploadId></InitiateMultipartUploadResult>',
        'UploadId',
      ),
      'xyz',
    );
  });
});
