// Run with `nx test memories-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { arrange, cleanPeople, type Placement } from './arrange.ts';

const thread: Placement[] = [
  { itemId: 'a', role: 'screenshot', position: 0 },
  { itemId: 'b', role: 'screenshot', position: 1 },
  { itemId: 'c', role: 'screenshot', position: 5 },
  { itemId: 'x', role: 'context', position: 0 },
  { itemId: 'y', role: 'context', position: 1 },
];

/** Each role's items in order, checking their positions say the same. */
const lists = (placements: Placement[]) => {
  const of = (role: Placement['role']) => {
    const items = placements.filter((p) => p.role === role);
    assert.deepEqual(
      items.map((p) => p.position),
      items.map((_, i) => i),
    );
    return items.map((p) => p.itemId).join('');
  };
  return [of('screenshot'), of('context')];
};

describe('arrange', () => {
  it('puts them in the order asked for', () => {
    assert.deepEqual(
      lists(
        arrange(thread, { screenshots: ['c', 'a', 'b'], context: ['y', 'x'] }),
      ),
      ['cab', 'yx'],
    );
  });

  it('changes the role of one listed under the other', () => {
    assert.deepEqual(
      lists(
        arrange(thread, { screenshots: ['a', 'x', 'c'], context: ['b', 'y'] }),
      ),
      ['axc', 'by'],
    );
  });

  it('keeps what is not listed, after what is', () => {
    assert.deepEqual(
      lists(arrange(thread, { screenshots: ['c'], context: [] })),
      ['cab', 'xy'],
    );
  });

  it("skips what isn't in the thread, and repeats", () => {
    assert.deepEqual(
      lists(
        arrange(thread, {
          screenshots: ['b', 'nope', 'b', 'a', 'c'],
          context: ['a', 'y', 'x'],
        }),
      ),
      ['bac', 'yx'],
    );
  });
});

describe('cleanPeople', () => {
  it('drops blanks and repeats', () => {
    assert.deepEqual(cleanPeople([' Alice ', '', 'bob', 'ALICE', 'Bob', ' ']), [
      'Alice',
      'bob',
    ]);
  });
});
