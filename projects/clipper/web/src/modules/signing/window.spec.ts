// Run with `nx test clipper-web` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  currentSigningWindow,
  secondsLeftInWindow,
  SIGNING_WINDOW_MS,
} from './window.ts';

describe('signing windows', () => {
  it('caches a redirect until the window it was signed in ends', () => {
    const start = 100 * SIGNING_WINDOW_MS;
    assert.equal(currentSigningWindow(start), 100);
    assert.equal(secondsLeftInWindow(start), SIGNING_WINDOW_MS / 1000);
    assert.equal(secondsLeftInWindow(start + SIGNING_WINDOW_MS - 10_000), 10);
  });

  it('never says zero, which would mean "don\'t cache" to some caches', () => {
    assert.equal(secondsLeftInWindow(101 * SIGNING_WINDOW_MS - 1), 1);
  });
});
