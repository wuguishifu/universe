import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:net';
import { after, describe, it } from 'node:test';

import { Port } from '../values';

import { assignPorts } from './ports';

function listen(host: string): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen({ port: 0, host }, () => {
      const address = server.address();
      resolve({
        server,
        port: typeof address === 'object' && address ? address.port : 0,
      });
    });
  });
}

describe('assignPorts', () => {
  const servers: Server[] = [];
  after(() => servers.forEach((server) => server.close()));

  it('keeps a free preferred port and gives the rest distinct ports', async () => {
    const { server, port: free } = await listen('127.0.0.1');
    await new Promise((resolve) => server.close(resolve));

    const ports = [new Port(free), new Port(), new Port()];
    await assignPorts(ports);
    assert.equal(ports[0]?.value, free);
    assert.equal(new Set(ports.map((p) => p.value)).size, 3);
  });

  it('moves off a preferred port something listens on, even only on 127.0.0.1', async () => {
    const { server, port: taken } = await listen('127.0.0.1');
    servers.push(server);

    const port = new Port(taken);
    await assignPorts([port]);
    assert.notEqual(port.value, taken);
  });

  it('gives the same preferred port to only one', async () => {
    const { server, port: free } = await listen('127.0.0.1');
    await new Promise((resolve) => server.close(resolve));

    const ports = [new Port(free), new Port(free)];
    await assignPorts(ports);
    assert.notEqual(ports[0]?.value, ports[1]?.value);
  });

  it("throws when a port is read before it's picked", () => {
    assert.throws(() => new Port().value, /read ports inside `env`/);
  });
});
