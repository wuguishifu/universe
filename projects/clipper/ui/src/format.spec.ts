// Run with `nx test clipper-ui` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatAutoKeep,
  formatDuration,
  formatRecordedDate,
  sharePath,
} from './format.ts';

describe('formatRecordedDate', () => {
  it('reads a recording time as written, without converting it', () => {
    // 23:30 local on the 31st stays the 31st whatever this machine's time zone.
    assert.equal(formatRecordedDate('2025-12-31T23:30:00'), 'Dec 31, 2025');
    assert.equal(formatRecordedDate('not a date'), null);
  });
});

describe('formatDuration', () => {
  it('shows minutes and padded seconds', () => {
    assert.equal(formatDuration(42.4), '0:42');
    assert.equal(formatDuration(605), '10:05');
    assert.equal(formatDuration(-3), '0:00');
  });
});

describe('formatAutoKeep', () => {
  it("counts the days left, down to the last and once it's due", () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const after = (hours: number) =>
      formatAutoKeep(new Date(now + hours * 3_600_000).toISOString(), now);
    assert.equal(after(7 * 24), 'Kept automatically in 7 days.');
    assert.equal(after(25), 'Kept automatically in 2 days.');
    assert.equal(after(24), 'Kept automatically within a day.');
    assert.equal(after(-1), 'Kept automatically within a day.');
  });
});

describe('sharePath', () => {
  it('carries the visibility version in share links', () => {
    assert.equal(sharePath('cut1', 3), '/clips/cut1?v=3');
  });
});
