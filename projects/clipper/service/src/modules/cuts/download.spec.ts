// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { canDownloadCut, cutFilename } from './download.ts';

describe('canDownloadCut', () => {
  const privateCut = { visibility: 'private', ownerId: 'owner' };
  const publicCut = { visibility: 'public', ownerId: 'owner' };

  it('lets the owner download their cut, public or private', () => {
    assert.equal(canDownloadCut(privateCut, 'owner'), true);
    assert.equal(canDownloadCut(publicCut, 'owner'), true);
  });

  it('lets anyone download a public cut, signed in or not', () => {
    assert.equal(canDownloadCut(publicCut, 'someone-else'), true);
    assert.equal(canDownloadCut(publicCut, null), true);
  });

  it("doesn't let anyone else download a private cut", () => {
    assert.equal(canDownloadCut(privateCut, 'someone-else'), false);
    assert.equal(canDownloadCut(privateCut, null), false);
  });
});

describe('cutFilename', () => {
  it('names it by its title', () => {
    assert.equal(cutFilename('Clutch ace'), 'Clutch ace.mp4');
  });

  it('replaces what file systems refuse', () => {
    assert.equal(cutFilename('1v3: "nice"?'), '1v3_ _nice__.mp4');
  });

  it('does without a title', () => {
    assert.equal(cutFilename('  '), 'Clip.mp4');
  });
});
