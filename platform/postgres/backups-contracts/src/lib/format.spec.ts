// Run with `nx test postgres-backups-contracts` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatBytes, formatDuration } from './format.ts';

describe('formatBytes', () => {
  it('uses powers of 1000 with about three significant digits', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(999), '999 B');
    assert.equal(formatBytes(1500), '1.50 KB');
    assert.equal(formatBytes(10_234_000_000), '10.2 GB');
    assert.equal(formatBytes(512_000_000), '512 MB');
  });

  it('moves up a unit when rounding would show 1000', () => {
    assert.equal(formatBytes(999_999), '1.00 MB');
    assert.equal(formatBytes(999_499), '999 KB');
    assert.equal(formatBytes(999_999_999_999), '1.00 TB');
  });
});

describe('formatDuration', () => {
  it('shows the two largest units', () => {
    assert.equal(formatDuration(150_000), '2m 30s');
    assert.equal(formatDuration(2 * 3_600_000), '2h');
    assert.equal(formatDuration(93_784_000), '1d 2h');
    assert.equal(formatDuration(7 * 86_400_000), '7d');
    assert.equal(formatDuration(86_400_000 + 5 * 60_000), '1d');
    assert.equal(formatDuration(450), '450ms');
  });
});
