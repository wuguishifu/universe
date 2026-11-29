// Run with `nx test platform-backups-contracts` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { backupRequestSchema } from './job.ts';

describe('backupRequestSchema', () => {
  it('takes a destination without a key', () => {
    const request = {
      source: { bucket: 'janktm-album', key: '.uploads/a/b/IMG_0001.HEIC' },
      destination: { bucket: 'janktm-album-backups' },
      sizeBytes: 1234,
    };
    assert.deepEqual(backupRequestSchema.parse(request), request);
  });

  it('refuses keys S3 would', () => {
    const tooLong = 'é'.repeat(513); // 1026 bytes
    assert.equal(
      backupRequestSchema.safeParse({
        source: { bucket: 'b', key: tooLong },
        destination: { bucket: 'd' },
      }).success,
      false,
    );
    assert.equal(
      backupRequestSchema.safeParse({
        source: { bucket: 'b', key: '' },
        destination: { bucket: 'd' },
      }).success,
      false,
    );
  });
});
