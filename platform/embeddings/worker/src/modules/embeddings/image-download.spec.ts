// Run with `nx test embeddings-worker` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';

import { downloadImage, type GetObject } from './image-download.ts';

const OBJECT = { bucket: 'images', key: 'a/master.webp' };

let dir: string;
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'image-download-spec-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** An object whose body is `chunks`, reporting `sizeBytes` (S3 can leave it out, as 0). */
const objectOf =
  (chunks: string[], sizeBytes: number): GetObject =>
  () =>
    Promise.resolve({
      body: Readable.from(chunks.map((chunk) => Buffer.from(chunk))),
      sizeBytes,
    });

describe('downloadImage', () => {
  it('writes the object to dest', async () => {
    const dest = path.join(dir, 'ok');
    const failure = await downloadImage(
      objectOf(['ab', 'cd'], 4),
      OBJECT,
      dest,
      10,
    );
    assert.equal(failure, undefined);
    assert.equal(await readFile(dest, 'utf8'), 'abcd');
  });

  it("fails the input as not_found when there's no such object", async () => {
    const failure = await downloadImage(
      () => Promise.resolve(undefined),
      OBJECT,
      path.join(dir, 'missing'),
      10,
    );
    assert.equal(failure?.error.code, 'not_found');
    assert.match(
      failure?.error.message ?? '',
      /s3:\/\/images\/a\/master\.webp/,
    );
  });

  it('fails the input as too_large from its reported size, without reading it', async () => {
    let read = false;
    const body = new Readable({
      read() {
        read = true;
        this.push(null);
      },
    });
    const failure = await downloadImage(
      () => Promise.resolve({ body, sizeBytes: 11 }),
      OBJECT,
      path.join(dir, 'big'),
      10,
    );
    assert.equal(failure?.error.code, 'too_large');
    assert.equal(read, false);
    assert.equal(body.destroyed, true);
  });

  it('fails the input as too_large when an unreported size runs over', async () => {
    const failure = await downloadImage(
      objectOf(['123456', '789012'], 0),
      OBJECT,
      path.join(dir, 'unreported'),
      10,
    );
    assert.equal(failure?.error.code, 'too_large');
  });

  it("throws when S3 itself fails, so the job's retried", async () => {
    await assert.rejects(
      downloadImage(
        () => Promise.reject(new Error('connect ECONNREFUSED')),
        OBJECT,
        path.join(dir, 'down'),
        10,
      ),
      /ECONNREFUSED/,
    );
  });
});
