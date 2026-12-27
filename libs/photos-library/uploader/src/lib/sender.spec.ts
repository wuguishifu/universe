import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { type UploadsApi, UploadQueue } from '@libs/photos-library-client';
import type { StartUploadBody } from '@libs/photos-library-contracts';

import { Connection } from './connection';
import { nodeUploads } from './node-uploads';
import { scan, type SourceFile, toUnits } from './scan';
import { Sender } from './sender';

const PART = 16 * 1024 ** 2;
const sidecar = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"><photoshop:DateCreated>2021-10-24T12:00:00-07:00</photoshop:DateCreated></rdf:Description></rdf:RDF></x:xmpmeta>`;

/** Storage and the service's health route, which can go down. */
class FakeServer {
  readonly bodies = new Map<string, Buffer>();
  readonly lengths: (string | undefined)[] = [];
  up = true;
  refuse = false;
  /** Goes down when this path is asked for. */
  downAt = '';
  /** Drops the connection halfway through its next answer for this path. */
  cutOffAt = '';
  private readonly server = http.createServer((request, response) => {
    if (this.downAt !== '' && request.url === this.downAt) {
      this.up = false;
      this.downAt = '';
    }
    if (this.cutOffAt !== '' && request.url === this.cutOffAt) {
      this.cutOffAt = '';
      response.writeHead(200, { 'content-length': '100' });
      response.write('<UploadId>');
      setTimeout(() => response.destroy(), 20);
      return;
    }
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
    started = [];
    dir = await mkdtemp(path.join(tmpdir(), 'uploader-sender-'));
    server = new FakeServer();
    url = await server.start();
  });
  afterEach(async () => {
    server.stop();
    await rm(dir, { recursive: true, force: true });
  });

  let started: StartUploadBody[] = [];
  const api = (): UploadsApi => ({
    start: (body) => {
      started.push(body);
      const { fileName, sizeBytes } = body;
      return Promise.resolve(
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
      );
    },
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
    const unused: string[] = [];
    let mostActive = 0;
    const sender = new Sender(
      queue,
      { id: 'a', title: 'A' },
      {
        concurrency,
        maxFailuresInARow: 5,
        onUnusedSidecar: ({ name }) => unused.push(name),
        onSettled: ({ name, phase }) => settled.push(`${name} ${phase}`),
      },
    );
    queue.subscribe(() => {
      mostActive = Math.max(mostActive, queue.getSnapshot().length);
    });
    return {
      sender,
      settled,
      unused,
      connection,
      mostActive: () => mostActive,
    };
  };

  const units = async () => toUnits(await scan([dir])).units;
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

  it("sends a file's sidecar as its date, and not as a file", async () => {
    await makePhotos(1);
    await writeFile(path.join(dir, '0.xmp'), sidecar);
    const { sender, settled, unused } = setUp();
    assert.deepEqual(await sender.send(await units()), { failed: [] });
    assert.deepEqual(settled, ['0.jpg uploaded']);
    assert.deepEqual(unused, []);
    assert.deepEqual([...server.bodies.keys()], ['/0.jpg']);
    assert.equal(started[0]?.sidecarTakenAt, Date.UTC(2021, 9, 24, 19));
  });

  it("sends a still and MOV that aren't a Live Photo without the sidecar they share", async () => {
    await makePhotos(1);
    await writeFile(path.join(dir, '0.mov'), 'not its video');
    await writeFile(path.join(dir, '0.xmp'), sidecar);
    const { sender, settled, unused } = setUp();
    assert.deepEqual(await sender.send(await units()), { failed: [] });
    assert.deepEqual(settled.sort(), ['0.jpg uploaded', '0.mov uploaded']);
    assert.deepEqual(unused, ['0.xmp']);
    assert.deepEqual(
      started.map((body) => body.sidecarTakenAt),
      [undefined, undefined],
    );
  });

  it('gives what failed back with its sidecar', async () => {
    await makePhotos(1);
    await writeFile(path.join(dir, '0.xmp'), sidecar);
    server.refuse = true;
    const { failed } = await setUp().sender.send(await units());
    assert.deepEqual(
      failed.map(({ files, sidecars }) =>
        [...files, ...sidecars].map(({ name }) => name),
      ),
      [['0.jpg', '0.xmp']],
    );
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

  it('waits out an outage before a big file is started or finished', async () => {
    await writeFile(path.join(dir, 'big.mov'), Buffer.alloc(2 * PART + 1));
    for (const step of ['/create', '/complete']) {
      const { sender, settled, connection } = setUp();
      server.downAt = step;
      const sending = sender.send(await units());
      while (!connection.offline) await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual(settled, []);
      server.up = true;
      assert.deepEqual(await sending, { failed: [] });
      assert.deepEqual(settled, ['big.mov uploaded']);
    }
  });

  it('tries again when the answer is cut off', async () => {
    await writeFile(path.join(dir, 'big.mov'), Buffer.alloc(2 * PART + 1));
    const { sender, settled } = setUp();
    server.cutOffAt = '/create';
    assert.deepEqual(await sender.send(await units()), { failed: [] });
    assert.equal(server.cutOffAt, '');
    assert.deepEqual(settled, ['big.mov uploaded']);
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
