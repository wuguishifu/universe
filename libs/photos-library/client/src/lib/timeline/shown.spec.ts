// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { countAdded, type Months } from './layout';
import {
  addOthers,
  keepUp,
  type LoadedMonths,
  showAll,
  showSelected,
} from './shown';

const ids = (...names: string[]) =>
  names.map((id) => ({ id, canDelete: true }));
const loaded = (months: Record<string, string[]>): LoadedMonths =>
  new Map(Object.entries(months).map(([m, names]) => [m, ids(...names)]));
const none: LoadedMonths = new Map();
const fresh = new Set<string>();

const december = new Set(['2025-12']);
const latest: Months = [
  { month: '2025-12', count: 3 },
  { month: '2025-10', count: 5 },
];
const shown = showAll(latest, loaded({ '2025-12': ['a', 'b', 'c'] }), fresh);

describe('keepUp', () => {
  it('is the same when nothing has changed', () => {
    const same = loaded({ '2025-12': ['a', 'b', 'c'] });
    assert.equal(keepUp(shown, latest, same, fresh, december), shown);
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
      fresh,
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
      fresh,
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
      fresh,
      december,
    );
    assert.deepEqual(next, [{ month: '2025-10', count: 5 }]);
  });

  it('shows a month as it is when it comes on screen', () => {
    const october = loaded({ '2025-10': ['1', '2', '3', '4', '5', '6'] });
    const next = keepUp(shown, latest, october, fresh, new Set(['2025-10']));
    assert.deepEqual(
      next.map(({ month, count, ids: items }) => [month, count, items?.length]),
      [
        // Off screen now, so only how many.
        ['2025-12', 3, undefined],
        ['2025-10', 6, 6],
      ],
    );
    assert.equal(
      keepUp(next, latest, october, fresh, new Set(['2025-10'])),
      next,
      'and settles there',
    );
  });

  it('keeps a month on screen while it loads again', () => {
    const now = [
      { month: '2025-12', count: 61 },
      { month: '2025-10', count: 5 },
    ];
    assert.equal(keepUp(shown, now, none, fresh, december), shown);
  });

  it('shows everything at once in an empty grid', () => {
    assert.deepEqual(keepUp([], latest, none, fresh, new Set()), latest);
    const empty: never[] = [];
    assert.equal(keepUp(empty, [], none, fresh, new Set()), empty);
  });
});

describe("a square of the app's own", () => {
  const group = { id: 'group', canDelete: false, selectable: false as const };
  const now = (...squares: LoadedMonth): LoadedMonths =>
    new Map([['2025-12', squares]]);
  type LoadedMonth = NonNullable<ReturnType<LoadedMonths['get']>>;
  const [a, b, c, added] = ids('a', 'b', 'c', 'new');
  assert.ok(a && b && c && added);

  it('shows at once, as what went in it goes, while new items wait', () => {
    const next = keepUp(
      shown,
      [
        { month: '2025-12', count: 3 },
        { month: '2025-10', count: 5 },
      ],
      now(added, group, c),
      fresh,
      december,
    );
    assert.deepEqual(next[0]?.ids, [group, c]);
    assert.equal(next[0]?.count, 2);
  });

  it('moves with what is in it', () => {
    const before = keepUp(shown, latest, now(a, b, c, group), fresh, december);
    const after = keepUp(before, latest, now(a, group, b, c), fresh, december);
    assert.deepEqual(after[0]?.ids, [a, group, b, c]);
    const same = now(a, group, b, c);
    assert.equal(keepUp(after, latest, same, fresh, december), after);
  });
});

describe('addOthers', () => {
  const stub = (id: string) => ({ id, canDelete: false, selectable: false });
  const now: Months = [
    { month: '2026-01', count: 3, others: ['group'] },
    { month: '2025-12', count: 3 },
    { month: '2025-11', count: 2, others: [] },
    { month: '2025-10', count: 5 },
  ];
  const january = new Set(['2026-01']);
  const both = new Set(['2026-01', '2025-12']);
  const added = addOthers(shown, now);

  it("shows the app's own squares in a month that isn't shown, and no more", () => {
    assert.deepEqual(
      added.map(({ month, count }) => [month, count]),
      [
        ['2026-01', 1],
        ['2025-12', 3],
        ['2025-10', 5],
      ],
    );
    assert.deepEqual(added[0]?.ids, [stub('group')]);
    assert.equal(countAdded(added, now), 4);
  });

  it('is the same when they all are', () => {
    assert.equal(addOthers(added, now), added);
    assert.equal(addOthers(shown, latest), shown);
  });

  it('still leaves what is new to wait once the month has loaded', () => {
    const group = { id: 'group', canDelete: false, selectable: false as const };
    const read: LoadedMonths = new Map([
      ['2026-01', [...ids('new'), group, ...ids('newer')]],
    ]);
    assert.equal(keepUp(added, now, read, fresh, both), added);
  });

  it('keeps them while the month has a list from before they were in it', () => {
    const old = loaded({ '2026-01': ['gone'] });
    assert.equal(keepUp(added, now, old, january, both), added);
  });

  it('loses the month when they go', () => {
    const next = keepUp(added, latest, none, fresh, january);
    assert.deepEqual(
      next.map(({ month }) => month),
      ['2025-12', '2025-10'],
    );
  });
});

describe('a list from before the last change', () => {
  const october = new Set(['2025-10']);
  const before = keepUp(shown, latest, none, fresh, october);

  it("isn't shown if it has fewer than there are now", () => {
    const old = loaded({ '2025-10': ['1', '2', '3', '4'] });
    const waiting = keepUp(before, latest, old, october, october);
    assert.equal(waiting, before);
    const now = loaded({ '2025-10': ['new', '1', '2', '3', '4'] });
    const next = keepUp(waiting, latest, now, fresh, october);
    assert.equal(next[1]?.ids?.length, 5);
    assert.equal(countAdded(next, latest), 0);
  });

  it('stands in if it has as many, until it has been read again', () => {
    const old = loaded({ '2025-10': ['1', '2', '3', '4', 'gone'] });
    const now = loaded({ '2025-10': ['new', '1', '2', '3', '4'] });
    for (const standIn of [
      keepUp(before, latest, old, october, october),
      showAll(latest, old, october),
    ]) {
      assert.equal(standIn[1]?.ids?.length, 5);
      assert.equal(keepUp(standIn, latest, old, october, october), standIn);
      const next = keepUp(standIn, latest, now, fresh, october);
      assert.deepEqual(next[1], {
        month: '2025-10',
        count: 5,
        ids: ids('new', '1', '2', '3', '4'),
      });
      assert.equal(keepUp(next, latest, now, fresh, october), next);
    }
  });

  it('settles if nothing in it had changed', () => {
    const same = loaded({ '2025-10': ['1', '2', '3', '4', '5'] });
    const standIn = keepUp(before, latest, same, october, october);
    const next = keepUp(standIn, latest, same, fresh, october);
    assert.equal(next[1]?.outdated, undefined);
    assert.equal(keepUp(next, latest, same, fresh, october), next);
  });
});

describe('showSelected', () => {
  const now: Months = [
    { month: '2026-01', count: 2 },
    { month: '2025-12', count: 5 },
    { month: '2025-11', count: 1 },
    { month: '2025-10', count: 6 },
    { month: '2025-09', count: 1 },
  ];
  const decemberNow = loaded({ '2025-12': ['new', 'a', 'between', 'b', 'c'] });
  const select = (newest: string, oldest: string, ...names: string[]) =>
    showSelected(shown, now, decemberNow, fresh, {
      newest,
      oldest,
      ids: new Set(names),
    });

  it("brings in only what's selected of a month on screen", () => {
    const next = select('2025-12', '2025-12', 'a', 'between', 'b');
    assert.deepEqual(next, [
      { month: '2025-12', count: 4, ids: ids('a', 'between', 'b', 'c') },
      { month: '2025-10', count: 5 },
    ]);
    assert.equal(countAdded(next, now), 6);
    assert.equal(keepUp(next, now, decemberNow, fresh, december), next);
  });

  it('brings in the months between its ends, and none outside them', () => {
    const next = select('2025-12', '2025-10', 'b', 'c', 'other');
    assert.deepEqual(
      next.map(({ month, count }) => [month, count]),
      [
        ['2025-12', 3],
        ['2025-11', 1],
        ['2025-10', 6],
      ],
    );
  });

  it('leaves everything to wait when none of it is selected', () => {
    assert.deepEqual(select('2025-12', '2025-12', 'a', 'b'), shown);
  });
});
