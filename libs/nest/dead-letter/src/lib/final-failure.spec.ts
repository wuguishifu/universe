import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isFinalFailure, replayableOptions } from './final-failure.ts';

class UnrecoverableError extends Error {
  override name = 'UnrecoverableError';
}

describe('isFinalFailure', () => {
  it('waits for the last attempt', () => {
    const opts = { attempts: 3 };
    assert.equal(
      isFinalFailure({ attemptsMade: 1, opts }, new Error('x')),
      false,
    );
    assert.equal(
      isFinalFailure({ attemptsMade: 2, opts }, new Error('x')),
      false,
    );
    assert.equal(
      isFinalFailure({ attemptsMade: 3, opts }, new Error('x')),
      true,
    );
  });

  it('takes a job without attempts as having one', () => {
    assert.equal(
      isFinalFailure({ attemptsMade: 1, opts: {} }, new Error('x')),
      true,
    );
  });

  it("doesn't wait when BullMQ won't retry", () => {
    assert.equal(
      isFinalFailure(
        { attemptsMade: 1, opts: { attempts: 3 } },
        new UnrecoverableError('x'),
      ),
      true,
    );
  });
});

describe('replayableOptions', () => {
  it("drops the job's identity and its flow", () => {
    assert.deepEqual(
      replayableOptions({
        jobId: 'backup-1',
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        parent: { id: 'p', queue: 'bull:q' },
        failParentOnFailure: true,
        removeOnFail: { age: 3600 },
        delay: 1000,
      }),
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnFail: { age: 3600 },
      },
    );
  });
});
