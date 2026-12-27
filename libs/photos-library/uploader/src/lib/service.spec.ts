import { ORPCError } from '@orpc/client';

import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createUploadsApi } from '@libs/photos-library-client';

import { Connection } from './connection';
import { createService } from './service';
import { SignedOutError } from './session';

const UPLOAD = { fileName: '1.jpg', sizeBytes: 1 };

describe('createService', () => {
  let url = '';
  let requests: { path?: string; authorization?: string; body: string }[] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { authorization } = request.headers;
      requests.push({ path: request.url, authorization, body });
      const good = authorization === 'Bearer new';
      response.writeHead(good ? 201 : 401, {
        'content-type': 'application/json',
      });
      response.end(
        JSON.stringify(
          good
            ? { uploadId: 'u1', mode: 'duplicate', duplicateOf: 'i1' }
            : { message: 'Unauthorized' },
        ),
      );
    });
  });
  beforeEach(async () => {
    requests = [];
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  const uploads = (token: (rejected?: string) => Promise<string>) =>
    createUploadsApi(createService(url, { token }, new Connection(url)));

  it('sends the whole request again with a new token when one is refused', async () => {
    const api = uploads((rejected) =>
      Promise.resolve(rejected === 'old' ? 'new' : 'old'),
    );
    assert.equal((await api.start(UPLOAD)).uploadId, 'u1');
    assert.deepEqual(
      requests.map(({ path, authorization }) => [path, authorization]),
      [
        ['/api/uploads', 'Bearer old'],
        ['/api/uploads', 'Bearer new'],
      ],
    );
    for (const { body } of requests) assert.deepEqual(JSON.parse(body), UPLOAD);
  });

  it("answers like the service would once it's signed out, so it isn't retried", async () => {
    const api = uploads(() => Promise.reject(new SignedOutError()));
    await assert.rejects(
      api.start(UPLOAD),
      (error) => error instanceof ORPCError && error.status === 401,
    );
    assert.deepEqual(requests, []);
  });
});
