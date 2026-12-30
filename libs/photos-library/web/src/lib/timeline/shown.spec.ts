// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { countAdded, type Months } from './layout';
import { keepUp, type LoadedMonths, showAll } from './shown';

const ids = (...names: string[]) =>
  names.map((id) => ({ id, canDelete: true }));
const loaded = (months: Record<string, string[]>): LoadedMonths =>
  new Map(Object.entries(months).map(([m, names]) => [m, ids(...names)]));
const none: LoadedMonths = new Map();

const december = new Set(['2025-12']);
const latest: Months = [
  { month: '2025-12', count: 3 },
  { month: '2025-10', count: 5 },
];
const shown = showAll(latest, loaded({ '2025-12': ['a', 'b', 'c'] }));

describe('keepUp', () => {
  it('is the same when nothing has changed', () => {
    const same = loaded({ '2025-12': ['a', 'b', 'c'] });
    assert.equal(keepUp(shown, latest, same, december), shown);
  });

  it("leaves what's new to wait", () => {
    const now: Months = [
      { month: '2026-01', count: 2 },
      { month: '2025-12', count: 4 },
      { month: '2025-10', count: 6 },
    ];
    const next = keepUp(
      shown,
      now,
      loaded({ '2025-12': ['new', 'a', 'b', 'c'] }),
      december,
    );
    assert.equal(next, shown);
    assert.equal(countAdded(next, now), 4);
  });

  it("takes out what's gone, though as many were added", () => {
    const next = keepUp(
      shown,
      latest,
      loaded({ '2025-12': ['new', 'a', 'c'] }),
      december,
    );
    assert.deepEqual(next[0], {
      month: '2025-12',
      count: 2,
      ids: ids('a', 'c'),
    });
    assert.equal(countAdded(next, latest), 1);
  });

  it('takes out a month with nothing left', () => {
    const next = keepUp(
      shown,
      [{ month: '2025-10', count: 5 }],
      none,
      december,
    );
    assert.deepEqual(next, [{ month: '2025-10', count: 5 }]);
  });

  it('shows a month as it is when it comes on screen', () => {
    const october = loaded({ '2025-10': ['1', '2', '3', '4', '5', '6'] });
    const next = keepUp(shown, latest, october, new Set(['2025-10']));
    assert.deepEqual(
      next.map(({ month, count, ids: items }) => [month, count, items?.length]),
      [
        // Off screen now, so only how many.
        ['2025-12', 3, undefined],
        ['2025-10', 6, 6],
      ],
    );
    assert.equal(
      keepUp(next, latest, october, new Set(['2025-10'])),
      next,
      'and settles there',
    );
  });

  it('keeps a month on screen while it loads again', () => {
    const now = [
      { month: '2025-12', count: 61 },
      { month: '2025-10', count: 5 },
    ];
    assert.equal(keepUp(shown, now, none, december), shown);
  });

  it('shows everything at once in an empty grid', () => {
    assert.deepEqual(keepUp([], latest, none, new Set()), latest);
    const empty: never[] = [];
    assert.equal(keepUp(empty, [], none, new Set()), empty);
  });
});
