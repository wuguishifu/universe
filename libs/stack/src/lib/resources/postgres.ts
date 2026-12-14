import type { Port } from '../values';

import {
  type ComposeService,
  ContainerResource,
  type PrepareContext,
} from './container';

export interface PostgresOptions {
  /** Databases to create. The first is the default for `url()` and `env()`. */
  databases?: string[];
  /** pgvector, since the insights schema's migration enables it. */
  image?: string;
}

/** A Postgres server that trusts every client, published on 127.0.0.1. */
export class Postgres extends ContainerResource {
  readonly databases: string[];
  private readonly image: string;

  constructor(
    name: string,
    readonly port: Port,
    {
      databases = ['universe'],
      image = 'pgvector/pgvector:pg17',
    }: PostgresOptions = {},
  ) {
    super(name);
    if (databases.length === 0) {
      throw new Error(`${name}: give at least one database`);
    }
    this.databases = databases;
    this.image = image;
  }

  url(database = this.databases[0]): string {
    return `postgres://postgres@127.0.0.1:${this.port.value}/${database}`;
  }

  /** The keys of the `platform/postgres` secrets path. */
  env(database = this.databases[0]) {
    return {
      UNIVERSE_DB_CONNECTION_STRING: this.url(database),
      UNIVERSE_DB_SSL: false,
    };
  }

  compose(): ComposeService {
    return {
      image: this.image,
      environment: {
        POSTGRES_USER: 'postgres',
        POSTGRES_HOST_AUTH_METHOD: 'trust',
      },
      ports: [{ container: 5432, host: this.port }],
      healthcheck: {
        test: ['CMD-SHELL', 'pg_isready --username postgres'],
        interval: '1s',
        timeout: '5s',
        retries: 30,
      },
    };
  }

  override async prepare({ exec, log }: PrepareContext): Promise<void> {
    for (const database of this.databases) {
      // names come from the stack definition, not from users
      await exec([
        'psql',
        '--username',
        'postgres',
        '--command',
        `CREATE DATABASE "${database}"`,
      ]);
    }
    log(`created ${this.databases.join(', ')}`);
  }

  describe(): string {
    return this.url();
  }
}
