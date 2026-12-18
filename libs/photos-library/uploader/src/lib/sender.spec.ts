import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { type UploadsApi, UploadQueue } from '@libs/photos-library-client';

import { Connection } from './connection';
import { nodeUploads } from './node-uploads';
import { scan, type SourceFile, toUnits } from './scan';
import { Sender } from './sender';

const PART = 16 * 1024 ** 2;

/** Storage and the service's health route, which can go down. */
class FakeServer {
  readonly bodies = new Map<string, Buffer>();
  readonly lengths: (string | undefined)[] = [];
  up = true;
  refuse = false;
  private readonly server = http.createServer((request, response) => {
    if (!this.up) {
      response.writeHead(502).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      if (request.method === 'POST') {
        response.end('<UploadId>s3-1</UploadId>');
        return;
      }
      if (request.method === 'PUT') {
        if (this.refuse) {
          response.writeHead(403).end();
          return;
        }
        this.bodies.set(request.url ?? '', Buffer.concat(chunks));
        this.lengths.push(request.headers['content-length']);
      }
      response.setHeader('etag', '"e"').end();
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}

describe('Sender', () => {
  let dir = '';
  let url = '';
  let server = new FakeServer();
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'uploader-sender-'));
    server = new FakeServer();
    url = await server.start();
  });
  afterEach(async () => {
    server.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const api = (): UploadsApi => ({
    start: ({ fileName, sizeBytes }) =>
      Promise.resolve(
        sizeBytes > 2 * PART
          ? {
              uploadId: fileName,
              mode: 'multipart',
              partSize: PART,
              partCount: Math.ceil(sizeBytes / PART),
              createUrl: `${url}/create`,
              createHeaders: {},
            }
          : {
              uploadId: fileName,
              mode: 'single',
              url: `${url}/${fileName}`,
              headers: {},
            },
      ),
    signParts: (id, { parts }) =>
      Promise.resolve({
        parts: parts.map(({ partNumber }) => ({
          partNumber,
          url: `${url}/${id}?part=${partNumber}`,
          headers: {},
        })),
        completeUrl: `${url}/complete`,
      }),
    complete: () => Promise.resolve(),
    abort: () => Promise.resolve({ abortUrl: null }),
  });

  const setUp = (concurrency = 4) => {
    const connection = new Connection(url, undefined, 20);
    const platform = nodeUploads(connection);
    const queue = new UploadQueue<SourceFile>(api(), platform, concurrency);
    const settled: string[] = [];
    let mostActive = 0;
    const sender = new Sender(
      queue,
      { id: 'a', title: 'A' },
      {
        concurrency,
        maxFailuresInARow: 5,
        onSettled: ({ name, phase }) => settled.push(`${name} ${phase}`),
      },
    );
    queue.subscribe(() => {
      mostActive = Math.max(mostActive, queue.getSnapshot().length);
    });
    return { sender, settled, connection, mostActive: () => mostActive };
  };

  const units = async () => toUnits((await scan([dir])).files);
  const makePhotos = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await writeFile(path.join(dir, `${i}.jpg`), `photo ${i}`);
    }
  };

  it('sends every file, holding only a few in the queue', async () => {
    await makePhotos(200);
    const { sender, settled, mostActive } = setUp();
    assert.deepEqual(await sender.send(await units()), { failed: [] });
    assert.equal(settled.length, 200);
    assert.equal(server.bodies.size, 200);
    assert.equal(server.bodies.get('/7.jpg')?.toString(), 'photo 7');
    assert.ok(mostActive() <= 6, `${mostActive()} at once`);
  });

  it('sends a big file in parts that add up to it', async () => {
    const bytes = Buffer.alloc(2 * PART + 12345, 'abcdefg');
    await writeFile(path.join(dir, 'big.mov'), bytes);
    assert.deepEqual(await setUp().sender.send(await units()), { failed: [] });
    const sent = [1, 2, 3].map(
      (n) => server.bodies.get(`/big.mov?part=${n}`) ?? Buffer.alloc(0),
    );
    assert.ok(Buffer.concat(sent).equals(bytes));
    assert.deepEqual([...server.lengths].sort(), [
      String(12345),
      String(PART),
      String(PART),
    ]);
  });

  it('waits out an outage without failing anything', async () => {
    await makePhotos(30);
    const { sender, settled, connection } = setUp();
    server.up = false;
    const sending = sender.send(await units());
    while (!connection.offline) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(settled, []);
    server.up = true;
    assert.deepEqual(await sending, { failed: [] });
    assert.equal(server.bodies.size, 30);
  });

  it('stops when every file fails', async () => {
    await makePhotos(50);
    server.refuse = true;
    const { failed, stopped } = await setUp(1).sender.send(await units());
    assert.equal(failed.length, 5);
    assert.match(stopped ?? '', /5 files in a row failed/);
  });

  it('finishes what it is sending when stopped', async () => {
    await makePhotos(50);
    const { sender, settled } = setUp(2);
    const sending = sender.send(await units());
    sender.stop('canceled');
    assert.deepEqual(await sending, { failed: [], stopped: 'canceled' });
    const uploaded = settled.filter((line) => line.endsWith('uploaded'));
    assert.equal(uploaded.length, 2);
    assert.equal(server.bodies.size, 2);
  });
});
