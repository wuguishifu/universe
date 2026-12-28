// Run with `nx test platform-backups-contracts` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { backupDeleteRequestSchema, backupRequestSchema } from './job.ts';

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

  it('takes an expected CRC64NVME, and only one that is 8 bytes of base64', () => {
    const request = {
      source: { bucket: 'b', key: 'k' },
      destination: { bucket: 'd' },
      expectedChecksumCrc64nvme: 'M3eFcAZSQlc=',
    };
    assert.deepEqual(backupRequestSchema.parse(request), request);
    for (const bad of ['', 'M3eFcAZSQlc', 'AAAAAA==', 'not base64!!']) {
      assert.equal(
        backupRequestSchema.safeParse({
          ...request,
          expectedChecksumCrc64nvme: bad,
        }).success,
        false,
        bad,
      );
    }
  });
});

describe('backupDeleteRequestSchema', () => {
  it('takes one key in one bucket', () => {
    const request = { bucket: 'app-backups', key: 'cuts/a/b/0.mp4' };
    assert.deepEqual(backupDeleteRequestSchema.parse(request), request);
  });

  it('needs both, so nothing deletes more than it means to', () => {
    for (const bad of [
      { bucket: 'app-backups' },
      { bucket: 'app-backups', key: '' },
      { bucket: '', key: 'a' },
    ]) {
      assert.equal(backupDeleteRequestSchema.safeParse(bad).success, false);
    }
  });
});
