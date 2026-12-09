// Run with `nx test postgres-backups-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  backupConfigSchema,
  parseDuration,
  parseSize,
} from './backup-config.schema.ts';

describe('parseDuration', () => {
  it('reads each unit', () => {
    assert.equal(parseDuration('90s'), 90_000);
    assert.equal(parseDuration('30m'), 30 * 60_000);
    assert.equal(parseDuration('2h'), 2 * 3_600_000);
    assert.equal(parseDuration('7d'), 7 * 86_400_000);
    assert.equal(parseDuration('1.5h'), 5_400_000);
    assert.equal(parseDuration(' 26H '), 26 * 3_600_000);
  });

  it('refuses anything else', () => {
    for (const bad of ['', '2', 'h', '2w', '2h30m', '-1h']) {
      assert.equal(parseDuration(bad), null, bad);
    }
  });
});

describe('parseSize', () => {
  it('reads decimal and binary units', () => {
    assert.equal(parseSize('500MB'), 500_000_000);
    assert.equal(parseSize('10GiB'), 10 * 1024 ** 3);
    assert.equal(parseSize('1.5 TB'), 1_500_000_000_000);
    assert.equal(parseSize('2kib'), 2048);
  });

  it('takes plain bytes as a number or a string', () => {
    assert.equal(parseSize(1234), 1234);
    assert.equal(parseSize('1234'), 1234);
    assert.equal(parseSize('1234B'), 1234);
  });

  it('refuses anything else', () => {
    for (const bad of ['', 'GiB', '10 GB extra', '10PB', '-5GB']) {
      assert.equal(parseSize(bad), null, bad);
    }
    assert.equal(parseSize(-1), null);
    assert.equal(parseSize(Number.NaN), null);
  });
});

describe('backupConfigSchema', () => {
  const minimal = {
    tables: { include: ['finance.*'] },
    schedules: { hourly: { cron: '0 * * * *', prefix: 'hourly/' } },
  };

  it('fills in defaults and lists schedules in order', () => {
    const config = backupConfigSchema.parse({
      ...minimal,
      schedules: {
        hourly: { cron: '0 * * * *', prefix: 'hourly/', alertAfter: '2h' },
        daily: { cron: '30 3 * * *', prefix: 'daily/' },
      },
      alerts: { totalSizeWarning: '10GiB' },
    });
    assert.deepEqual(config, {
      tables: { include: ['finance.*'], exclude: [] },
      timezone: 'UTC',
      alerts: { totalSizeWarning: 10 * 1024 ** 3, repeatAfter: 12 * 3_600_000 },
      schedules: [
        {
          name: 'hourly',
          cron: '0 * * * *',
          prefix: 'hourly/',
          alertAfterMs: 7_200_000,
        },
        {
          name: 'daily',
          cron: '30 3 * * *',
          prefix: 'daily/',
          alertAfterMs: null,
        },
      ],
    });
  });

  it('refuses prefixes that overlap', () => {
    const result = backupConfigSchema.safeParse({
      ...minimal,
      schedules: {
        all: { cron: '0 * * * *', prefix: 'backups/' },
        daily: { cron: '0 3 * * *', prefix: 'backups/daily/' },
      },
    });
    assert.equal(result.success, false);
  });

  it('refuses table patterns without a schema, and unknown keys', () => {
    for (const config of [
      { ...minimal, tables: { include: ['clips'] } },
      { ...minimal, tables: { include: ['a.b.c'] } },
      { ...minimal, tabels: {} },
      { ...minimal, schedules: {} },
      {
        ...minimal,
        schedules: { Hourly: { cron: '0 * * * *', prefix: 'h/' } },
      },
      { ...minimal, timezone: 'Mars/Olympus_Mons' },
      { ...minimal, alerts: { totalSizeWarning: 'lots' } },
    ]) {
      assert.equal(
        backupConfigSchema.safeParse(config).success,
        false,
        JSON.stringify(config),
      );
    }
  });
});
