// Run with `nx test postgres-backups-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  exactTablePattern,
  libpqEnvironment,
  pgDumpArgs,
  pgDumpMajor,
} from './pg-dump-args.ts';

describe('libpqEnvironment', () => {
  it('splits a connection string into libpq variables', () => {
    assert.deepEqual(
      libpqEnvironment(
        'postgres://backup%40svc:p%40ss%3Aword@db.example.com:6543/universe?sslmode=require',
      ),
      {
        PGHOST: 'db.example.com',
        PGPORT: '6543',
        PGDATABASE: 'universe',
        PGUSER: 'backup@svc',
        PGPASSWORD: 'p@ss:word',
        PGSSLMODE: 'require',
      },
    );
  });

  it('defaults the port and unbrackets IPv6 hosts', () => {
    assert.deepEqual(libpqEnvironment('postgresql://[::1]/universe'), {
      PGHOST: '::1',
      PGPORT: '5432',
      PGDATABASE: 'universe',
    });
  });

  it('refuses what it would otherwise drop', () => {
    assert.throws(
      () => libpqEnvironment('postgres://h/universe?ssl=true'),
      /"ssl"/,
    );
    assert.throws(() => libpqEnvironment('postgres://h/'), /names no database/);
    assert.throws(() => libpqEnvironment('mysql://h/universe'), /postgres/);
  });
});

describe('exactTablePattern', () => {
  it('quotes both parts so wildcards are literal', () => {
    assert.equal(
      exactTablePattern('insights', 'message_embeddings'),
      '"insights"."message_embeddings"',
    );
    assert.equal(exactTablePattern('a', 'we*ird"name'), '"a"."we*ird""name"');
  });
});

describe('pgDumpArgs', () => {
  it('leaves out the rows of each table given, and only those', () => {
    const args = pgDumpArgs([
      { schema: 'insights', table: 'message_embeddings' },
    ]);
    assert.ok(args.includes('--format=custom'));
    assert.ok(
      args.includes('--exclude-table-data="insights"."message_embeddings"'),
    );
    assert.equal(
      args.filter((arg) => arg.startsWith('--exclude-table-data')).length,
      1,
    );
    assert.ok(
      !args.some(
        (arg) => arg.startsWith('--file') || arg.startsWith('--dbname'),
      ),
    );
  });
});

describe('pgDumpMajor', () => {
  it('reads the major version', () => {
    assert.equal(
      pgDumpMajor('pg_dump (PostgreSQL) 18.1 (Debian 18.1-1.pgdg13+1)'),
      18,
    );
    assert.equal(pgDumpMajor('pg_dump (PostgreSQL) 17.6'), 17);
    assert.equal(pgDumpMajor('something else'), null);
  });
});
