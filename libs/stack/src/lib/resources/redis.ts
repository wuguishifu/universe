import type { Port } from '../values';

import { type ComposeService, ContainerResource } from './container';

/** A Redis with nothing saved to disk. */
export class Redis extends ContainerResource {
  constructor(
    name: string,
    readonly port: Port,
  ) {
    super(name);
  }

  get url(): string {
    return `redis://127.0.0.1:${this.port.value}`;
  }

  /** The keys of the `platform/redis` secrets path. */
  env() {
    return { REDIS_URL: this.url };
  }

  compose(): ComposeService {
    return {
      image: 'redis:7-alpine',
      command: ['redis-server', '--save', '', '--appendonly', 'no'],
      ports: [{ container: 6379, host: this.port }],
      healthcheck: {
        test: ['CMD', 'redis-cli', 'ping'],
        interval: '1s',
        timeout: '5s',
        retries: 30,
      },
    };
  }

  describe(): string {
    return this.url;
  }
}
