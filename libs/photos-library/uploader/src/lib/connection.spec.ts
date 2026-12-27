import { ORPCError } from '@orpc/client';

import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Connection } from './connection';

describe('Connection.retry', () => {
  let up = true;
  let connection = new Connection('');
  const server = http.createServer((_, response) =>
    response.writeHead(up ? 200 : 502).end(),
  );
  beforeEach(async () => {
    up = true;
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    const { port } = server.address() as AddressInfo;
    connection = new Connection(`http://127.0.0.1:${port}`, undefined, 20);
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it('waits out an outage, however long', async () => {
    up = false;
    let calls = 0;
    const result = connection.retry(async () => {
      calls++;
      if (up) return 'answer';
      await connection.check();
      throw new Error('fetch failed');
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(calls, 1);
    up = true;
    assert.equal(await result, 'answer');
  });

  it("gives up on a failure that isn't an outage", async () => {
    let calls = 0;
    const failing = (error: Error) => () => {
      calls++;
      return Promise.reject(error);
    };
    await assert.rejects(connection.retry(failing(new Error('odd'))), /odd/);
    assert.equal(calls, 4);
    calls = 0;
    const refused = new ORPCError('NOT_FOUND', { status: 404 });
    await assert.rejects(connection.retry(failing(refused)));
    assert.equal(calls, 1);
  });
});
