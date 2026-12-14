import { connect, createServer } from 'node:net';

import type { Port } from '../values';

/** Binds the port on every interface and returns the port it got, or undefined if it's taken. */
function tryListen(port: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', () => resolve(undefined));
    server.listen({ port, host: '0.0.0.0', exclusive: true }, () => {
      const address = server.address();
      const bound =
        typeof address === 'object' && address ? address.port : undefined;
      server.close(() => resolve(bound));
    });
  });
}

/** Whether something accepts connections on 127.0.0.1 at this port. */
export function accepts(port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    const done = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * Whether the port is free. Binding alone isn't enough on macOS, where a socket can bind an
 * address that another socket already holds on the wildcard, so it also tries connecting.
 */
async function isFree(port: number): Promise<boolean> {
  return (await tryListen(port)) === port && !(await accepts(port));
}

/** Picks every port: its preferred one when that's free, otherwise one the OS hands out. */
export async function assignPorts(ports: Port[]): Promise<void> {
  const taken = new Set<number>();
  for (const port of ports) {
    let value: number | undefined;
    if (port.preferred !== undefined && !taken.has(port.preferred)) {
      if (await isFree(port.preferred)) value = port.preferred;
    }
    while (value === undefined || taken.has(value)) {
      const candidate = await tryListen(0);
      if (candidate !== undefined && (await isFree(candidate)))
        value = candidate;
    }
    taken.add(value);
    port.assign(value);
  }
}
