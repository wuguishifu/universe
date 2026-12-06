// Run with `nx test convex-app`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  legacyFields,
  newShape,
  newShapePatch,
} from '../convex/clipper/legacy.ts';

const SHA256 = 'a'.repeat(64);

type Clip = Parameters<typeof legacyFields>[0];

/** A clip as it was before the move: only the old top-level fields. */
function oldClip(extra: Partial<Clip> = {}): Clip {
  return {
    _id: 'clip1',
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

describe('legacyFields', () => {
  it('reads the old fields', () => {
    assert.deepEqual(legacyFields(oldClip()), {
      sha256: SHA256,
      bucket: 'clipper',
      key: `proxies/${SHA256}.mp4`,
      fileId: 'medal-file',
    });
  });

  it('reads legacy and proxy once the old fields are gone', () => {
    const migrated = oldClip(newShapePatch(oldClip()));
    const newOnly = {
      ...migrated,
      sha256: undefined,
      bucket: undefined,
      key: undefined,
      fileId: undefined,
    };
    assert.deepEqual(legacyFields(newOnly), legacyFields(oldClip()));
  });

  it('throws for a clip with neither', () => {
    assert.throws(
      () => legacyFields(oldClip({ sha256: undefined })),
      /has no SHA-256 or proxy/,
    );
  });
});

describe('newShape', () => {
  it('is what upsertClip writes alongside the old fields', () => {
    assert.deepEqual(
      newShape({ sha256: SHA256, bucket: 'b', key: 'k', fileGuid: 'guid' }),
      {
        legacy: { sha256: SHA256, fileGuid: 'guid' },
        proxy: { bucket: 'b', key: 'k' },
      },
    );
  });

  it("keeps a Medal ID a resubmission leaves out, as upsertClip's patch does", () => {
    // Saved with both IDs; resubmitted (as upsertClip builds it) without fileGuid.
    const existing = oldClip({ fileGuid: 'medal-guid' });
    const resubmission = {
      sha256: SHA256,
      bucket: 'clipper',
      key: 'proxies/new.mp4',
      fileId: 'medal-file',
    };
    const { legacy, proxy } = newShape({
      ...legacyFields(existing),
      ...resubmission,
    });
    assert.deepEqual(legacy, {
      sha256: SHA256,
      fileId: 'medal-file',
      fileGuid: 'medal-guid',
    });
    // What the resubmission does give wins.
    assert.deepEqual(proxy, { bucket: 'clipper', key: 'proxies/new.mp4' });
  });
});
