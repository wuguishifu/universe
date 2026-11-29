// Run with `nx test backups-worker` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isPermanentS3Error } from './errors.ts';

function s3Error(name: string, httpStatusCode: number) {
  return Object.assign(new Error(name), {
    name,
    $metadata: { httpStatusCode },
  });
}

describe('isPermanentS3Error', () => {
  it('gives up on permissions and missing buckets', () => {
    assert.equal(isPermanentS3Error(s3Error('AccessDenied', 403)), true);
    assert.equal(isPermanentS3Error(s3Error('NoSuchBucket', 404)), true);
    // A HEAD's 403 has no code.
    assert.equal(isPermanentS3Error(s3Error('Forbidden', 403)), true);
  });

  it('retries what could pass', () => {
    assert.equal(isPermanentS3Error(s3Error('SlowDown', 503)), false);
    assert.equal(isPermanentS3Error(s3Error('InternalError', 500)), false);
    assert.equal(isPermanentS3Error(s3Error('BadDigest', 400)), false);
    assert.equal(isPermanentS3Error(new Error('socket hang up')), false);
    assert.equal(isPermanentS3Error('nope'), false);
  });
});
