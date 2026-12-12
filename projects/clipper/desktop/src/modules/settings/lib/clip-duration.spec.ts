// Run with `nx test-web clipper-desktop` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  clampClipSeconds,
  formatClipSeconds,
  MAX_CLIP_SECONDS,
  MIN_CLIP_SECONDS,
  snapClipSeconds,
} from './clip-duration.ts';

describe('snapClipSeconds', () => {
  it('snaps to a tick within 5 seconds of it', () => {
    assert.equal(snapClipSeconds(56), 60);
    assert.equal(snapClipSeconds(64), 60);
    assert.equal(snapClipSeconds(65), 60);
    assert.equal(snapClipSeconds(25), 30);
    assert.equal(snapClipSeconds(116), 120);
  });

  it('leaves values away from a tick as they are, in whole seconds', () => {
    assert.equal(snapClipSeconds(66), 66);
    assert.equal(snapClipSeconds(45), 45);
    assert.equal(snapClipSeconds(74.6), 75);
    assert.equal(snapClipSeconds(84), 84);
  });

  it('keeps the value in range', () => {
    assert.equal(snapClipSeconds(0), MIN_CLIP_SECONDS);
    assert.equal(snapClipSeconds(-20), MIN_CLIP_SECONDS);
    assert.equal(snapClipSeconds(500), MAX_CLIP_SECONDS);
    assert.equal(snapClipSeconds(Number.NaN), MAX_CLIP_SECONDS);
  });

  it('snaps to the nearer tick when two are close', () => {
    assert.equal(snapClipSeconds(14, [10, 20], 5), 10);
    assert.equal(snapClipSeconds(16, [10, 20], 5), 20);
  });
});

describe('clampClipSeconds', () => {
  it('keeps the value in range without snapping', () => {
    assert.equal(clampClipSeconds(61), 61);
    assert.equal(clampClipSeconds(59.6), 60);
    assert.equal(clampClipSeconds(3), MIN_CLIP_SECONDS);
    assert.equal(clampClipSeconds(121), MAX_CLIP_SECONDS);
    assert.equal(clampClipSeconds(Number.NaN), MAX_CLIP_SECONDS);
  });
});

describe('formatClipSeconds', () => {
  it('shows minutes and padded seconds', () => {
    assert.equal(formatClipSeconds(30), '0:30');
    assert.equal(formatClipSeconds(90), '1:30');
    assert.equal(formatClipSeconds(120), '2:00');
    assert.equal(formatClipSeconds(67.9), '1:07');
  });
});
