// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type Copy, planMerge } from './merge-plan.ts';

const copy = (id: string, values: Partial<Copy> = {}): Copy => ({
  id,
  status: 'ready',
  motionSizeBytes: null,
  takenAtSource: 'metadata',
  ...values,
});

/** The keeper's ID, the copies' and whose capture time it takes; or why not. */
const plan = (...items: Copy[]) => {
  const result = planMerge(items);
  return 'leave' in result
    ? result.leave
    : [
        result.keeper.id,
        result.copies.map((c) => c.id),
        result.takenAtFrom?.id ?? null,
      ];
};

describe('planMerge', () => {
  it('keeps the first uploaded of equals, whatever order they come in', () => {
    assert.deepEqual(plan(copy('b'), copy('c'), copy('a')), [
      'a',
      ['b', 'c'],
      null,
    ]);
  });

  it('keeps one that is listed over one that failed', () => {
    assert.deepEqual(plan(copy('a', { status: 'failed' }), copy('b')), [
      'b',
      ['a'],
      null,
    ]);
  });

  it("keeps a Live Photo's video, and takes a better capture time from a copy", () => {
    assert.deepEqual(
      plan(
        copy('a'),
        copy('b', { motionSizeBytes: 5, takenAtSource: 'lastModified' }),
      ),
      ['b', ['a'], 'a'],
    );
  });

  it('prefers the better capture time', () => {
    assert.deepEqual(plan(copy('a', { takenAtSource: 'folder' }), copy('b')), [
      'b',
      ['a'],
      null,
    ]);
  });

  it('leaves them alone while one is being processed', () => {
    assert.match(
      String(plan(copy('a'), copy('b', { status: 'pending' }))),
      /processed/,
    );
  });

  it('leaves them alone if a video would be lost', () => {
    assert.match(
      String(
        plan(
          copy('a', { motionSizeBytes: 5 }),
          copy('b', { motionSizeBytes: 6 }),
        ),
      ),
      /different/,
    );
    assert.match(
      String(
        plan(copy('a'), copy('b', { status: 'failed', motionSizeBytes: 5 })),
      ),
      /only one that failed/,
    );
  });

  it('has nothing to do for one item', () => {
    assert.equal(plan(copy('a')), 'there is only one');
  });
});
