// Run with `nx test convex-app`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { newShapePatch } from '../convex/clipper/legacy.ts';

const SHA256 = 'a'.repeat(64);

type Clip = Parameters<typeof newShapePatch>[0];

/** A clip as it was before the move: only the old top-level fields. */
function oldClip(extra: Partial<Clip> = {}): Clip {
  return {
    sha256: SHA256,
    bucket: 'clipper',
    key: `proxies/${SHA256}.mp4`,
    fileId: 'medal-file',
    ...extra,
  };
}

describe('newShapePatch', () => {
  it('copies the old fields into legacy and proxy', () => {
    assert.deepEqual(newShapePatch(oldClip()), {
      legacy: { sha256: SHA256, fileId: 'medal-file' },
      proxy: { bucket: 'clipper', key: `proxies/${SHA256}.mp4` },
    });
  });

  it('leaves out Medal IDs a clip never had', () => {
    const { legacy } = newShapePatch(oldClip({ fileId: undefined }));
    assert.deepEqual(legacy, { sha256: SHA256 });
  });

  it('does nothing to a clip that already has both, so it can run again', () => {
    const clip = oldClip(newShapePatch(oldClip()));
    assert.deepEqual(newShapePatch(clip), {});
  });

  it('does nothing to a clip with no old fields', () => {
    const clip = oldClip({
      sha256: undefined,
      bucket: undefined,
      key: undefined,
    });
    assert.deepEqual(newShapePatch(clip), {});
  });
});
