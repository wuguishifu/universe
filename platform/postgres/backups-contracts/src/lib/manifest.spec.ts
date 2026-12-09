// Run with `nx test postgres-backups-contracts` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { backupKeys, backupStamp, manifestKeyFor } from './manifest.ts';

describe('backupStamp', () => {
  it('drops milliseconds and colons', () => {
    assert.equal(
      backupStamp(new Date('2026-12-08T13:00:05.123Z')),
      '2026-12-08T13-00-05Z',
    );
  });

  it('sorts in time order as a string', () => {
    const earlier = backupStamp(new Date('2026-12-08T09:59:59Z'));
    const later = backupStamp(new Date('2026-12-08T10:00:00Z'));
    assert.ok(earlier < later);
  });
});

describe('backupKeys', () => {
  it('puts the dump and manifest side by side under the prefix', () => {
    assert.deepEqual(
      backupKeys('hourly/', 'universe', new Date('2026-12-08T13:00:00Z')),
      {
        dumpKey: 'hourly/universe-2026-12-08T13-00-00Z.dump',
        manifestKey: 'hourly/universe-2026-12-08T13-00-00Z.json',
      },
    );
  });
});

describe('manifestKeyFor', () => {
  it("is the dump's key with .json", () => {
    assert.equal(
      manifestKeyFor('daily/universe-2026-12-08T03-30-00Z.dump'),
      'daily/universe-2026-12-08T03-30-00Z.json',
    );
  });

  it('refuses anything but a dump', () => {
    assert.throws(() => manifestKeyFor('daily/notes.txt'));
  });
});
