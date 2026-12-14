import { parse } from 'yaml';

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { type ComposeService, ContainerResource } from '../resources/container';
import { Port } from '../values';

import { Compose } from './compose';

class FakeResource extends ContainerResource {
  constructor(private readonly service: ComposeService) {
    super('fake');
  }

  compose(): ComposeService {
    return this.service;
  }

  describe(): string {
    return 'fake';
  }
}

function assigned(value: number): Port {
  const port = new Port();
  port.assign(value);
  return port;
}

describe('Compose.write', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stack-compose-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  function written(service: ComposeService) {
    const compose = new Compose('stack-test', dir);
    compose.write([new FakeResource(service)]);
    const file: unknown = parse(readFileSync(compose.file, 'utf8'));
    assert.ok(typeof file === 'object' && file !== null && 'services' in file);
    const services = file.services;
    assert.ok(
      typeof services === 'object' && services !== null && 'fake' in services,
    );
    return services.fake;
  }

  it("escapes `$` so compose doesn't read it as a variable", () => {
    const service = written({
      image: 'example',
      entrypoint: ['/bin/sh', '-c', 'exec "$@"'],
      command: ['--secret', 'a$b'],
      environment: { VALUE: '$HOME' },
      ports: [],
      healthcheck: { test: ['CMD-SHELL', 'test -n "$PORT"'] },
    });
    assert.deepEqual(service, {
      image: 'example',
      entrypoint: ['/bin/sh', '-c', 'exec "$$@"'],
      command: ['--secret', 'a$$b'],
      environment: { VALUE: '$$HOME' },
      ports: [],
      healthcheck: { test: ['CMD-SHELL', 'test -n "$$PORT"'] },
      labels: { 'dev.universe.stack': 'stack-test' },
    });
  });

  it('publishes on 127.0.0.1, with a Port as the container port too', () => {
    const service = written({
      image: 'example',
      ports: [
        { container: 5432, host: assigned(15432) },
        { container: assigned(13210), host: assigned(13210) },
      ],
      healthcheck: { test: ['CMD', 'true'] },
    });
    assert.ok(typeof service === 'object' && service !== null);
    assert.ok('ports' in service);
    assert.deepEqual(service.ports, [
      '127.0.0.1:15432:5432',
      '127.0.0.1:13210:13210',
    ]);
  });
});
