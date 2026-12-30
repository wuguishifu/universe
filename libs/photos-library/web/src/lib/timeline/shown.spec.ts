// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { countAdded, type Months } from './layout';
import {
  keepUp,
  type LoadedMonths,
  showAll,
  showSelected,
  upToDate,
} from './shown';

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

describe('upToDate', () => {
  const october = new Set(['2025-10']);
  const old = loaded({ '2025-10': ['1', '2', '3', '4'] });

  it("doesn't start a month from a list that's behind", () => {
    const current = upToDate(old, october, latest);
    assert.equal(current.size, 0);
    // It keeps its room until it has been read again, and then has them all.
    const before = keepUp(shown, latest, none, october);
    const waiting = keepUp(before, latest, old, october, current);
    assert.equal(waiting, before);
    const now = loaded({ '2025-10': ['new', '1', '2', '3', '4'] });
    const next = keepUp(waiting, latest, now, october, now);
    assert.equal(next[1]?.ids?.length, 5);
    assert.equal(countAdded(next, latest), 0);
  });

  it('starts from one that has as many, or was read since', () => {
    const same = loaded({ '2025-10': ['1', '2', '3', '4', '5'] });
    assert.deepEqual(upToDate(same, october, latest), same);
    assert.deepEqual(upToDate(old, new Set(), latest), old);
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
    showSelected(shown, now, decemberNow, {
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
    assert.equal(keepUp(next, now, decemberNow, december), next);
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
