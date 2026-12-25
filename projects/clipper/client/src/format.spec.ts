// Run with `nx test clipper-client` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatDuration, formatRecordedDate, sharePath } from './format.ts';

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

describe('sharePath', () => {
  it('carries the visibility version in share links', () => {
    assert.equal(sharePath('cut1', 3), '/clips/cut1?v=3');
  });
});
