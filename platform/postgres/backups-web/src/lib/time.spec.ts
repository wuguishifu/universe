// Run with `nx test postgres-backups-web` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { relativeTime } from './time.ts';

describe('relativeTime', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');

  it('names the largest whole unit, past or future', () => {
    assert.equal(relativeTime('2026-12-08T11:57:30Z', now), '2m ago');
    assert.equal(relativeTime('2026-12-08T14:59:00Z', now), 'in 2h');
    assert.equal(relativeTime('2026-12-06T11:00:00Z', now), '2d ago');
    assert.equal(relativeTime('2026-12-08T11:59:58Z', now), 'just now');
  });
});
