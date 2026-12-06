// Run with `nx test convex-app`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dropOldFieldsPatch } from '../convex/clipper/legacy.ts';

const SHA256 = 'a'.repeat(64);
const PROXY = { bucket: 'clipper', key: `proxies/${SHA256}.mp4` };
const UNSET = {
  sha256: undefined,
  bucket: undefined,
  key: undefined,
  fileId: undefined,
};

type Clip = Parameters<typeof dropOldFieldsPatch>[0];

/** A clip as it was before the move: only the old top-level fields. */
function oldClip(extra: Partial<Clip> = {}): Clip {
  return { sha256: SHA256, ...PROXY, fileId: 'medal-file', ...extra };
}

describe('dropOldFieldsPatch', () => {
  it('unsets the old fields of a clip that was copied', () => {
    const clip = oldClip({
      legacy: { sha256: SHA256, fileId: 'medal-file' },
      proxy: PROXY,
    });
    assert.deepEqual(dropOldFieldsPatch(clip), UNSET);
  });

  it('copies them into legacy and proxy first if they never were', () => {
    assert.deepEqual(dropOldFieldsPatch(oldClip()), {
      legacy: { sha256: SHA256, fileId: 'medal-file' },
      proxy: PROXY,
      ...UNSET,
    });
  });

  it('unsets only the fields a clip has', () => {
    const clip = oldClip({ fileId: undefined, fileGuid: 'guid' });
    const patch = dropOldFieldsPatch(clip);
    assert.deepEqual(Object.keys(patch).sort(), [
      'bucket',
      'fileGuid',
      'key',
      'legacy',
      'proxy',
      'sha256',
    ]);
    assert.deepEqual(patch.legacy, { sha256: SHA256, fileGuid: 'guid' });
  });

  it("refuses to drop Medal IDs it can't keep", () => {
    const clip = oldClip({ sha256: undefined, proxy: PROXY });
    assert.throws(() => dropOldFieldsPatch(clip), /Medal IDs/);
  });

  it("refuses to drop half a proxy's place it can't keep", () => {
    const clip = oldClip({ key: undefined, legacy: { sha256: SHA256 } });
    assert.throws(() => dropOldFieldsPatch(clip), /bucket and key/);
  });

  it('drops Medal IDs that legacy already has', () => {
    const clip = oldClip({
      sha256: undefined,
      legacy: { sha256: SHA256, fileId: 'medal-file' },
      proxy: PROXY,
    });
    const { sha256: _sha256, ...unset } = UNSET;
    assert.deepEqual(dropOldFieldsPatch(clip), unset);
  });

  it('does nothing to a clip with no old fields, so it can run again', () => {
    const clip = oldClip({
      ...UNSET,
      legacy: { sha256: SHA256 },
      proxy: PROXY,
    });
    assert.deepEqual(dropOldFieldsPatch(clip), {});
  });
});
