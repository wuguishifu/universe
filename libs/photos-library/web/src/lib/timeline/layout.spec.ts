// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  countAdded,
  GAP,
  type Layout,
  layOut,
  monthAt,
  newestAdded,
  rowsBetween,
  samePlace,
  yearMarks,
} from './layout';

/** Three columns of 100. */
const WIDTH = 300 + 2 * GAP;

const months = [
  { month: '2025-12', count: 4 },
  { month: '2025-10', count: 9 },
  { month: '2024-01', count: 1 },
];

const layout = layOut(months, WIDTH);

/** The square at the start of the row at `offset`, by how far from the end of its month it is. */
function squareAt({ rows, months: counts }: Layout, offset: number) {
  const row = rows.find(({ top }) => top === offset);
  if (row?.type !== 'squares') return undefined;
  const count = counts.find(({ month }) => month === row.month)?.count ?? 0;
  return [row.month, count - row.start];
}

describe('layOut', () => {
  it('gives each month a heading and rows of its squares', () => {
    assert.equal(layout.columns, 3);
    assert.equal(layout.size, 100);
    assert.deepEqual(
      layout.rows.map((row) =>
        row.type === 'heading' ? row.month : [row.start, row.end],
      ),
      [
        '2025-12',
        [0, 3],
        [3, 4],
        '2025-10',
        [0, 3],
        [3, 6],
        [6, 9],
        '2024-01',
        [0, 1],
      ],
    );
  });

  it('puts each row under the last', () => {
    for (const [i, row] of layout.rows.entries()) {
      const above = layout.rows[i - 1];
      if (!above) continue;
      const gap = above.type === 'squares' ? GAP : 0;
      assert.equal(row.top, above.top + above.height + gap);
    }
  });

  it('is empty without months', () => {
    assert.equal(layOut([], WIDTH).height, 0);
  });
});

describe('rowsBetween', () => {
  it('has rows only partly there', () => {
    const [, first, second] = layout.rows;
    assert.ok(first && second);
    assert.deepEqual(
      rowsBetween(layout, first.top + 50, second.top + 1),
      [1, 3],
    );
  });

  it('has nothing past the end', () => {
    const { length } = layout.rows;
    assert.deepEqual(
      rowsBetween(layout, layout.height + 1, layout.height + 500),
      [length, length],
    );
  });
});

describe('monthAt', () => {
  it('is the one whose heading was last', () => {
    const [first, second, last] = layout.months;
    assert.ok(first && second && last);
    assert.equal(monthAt(layout, -10), first);
    assert.equal(monthAt(layout, second.top - 1), first);
    assert.equal(monthAt(layout, second.top), second);
    assert.equal(monthAt(layout, layout.height + 10), last);
  });
});

describe('samePlace', () => {
  const row = layout.rows[5];
  assert.ok(row);

  it('moves down by what was added above', () => {
    const next = layOut([{ month: '2026-01', count: 5 }, ...months], WIDTH);
    const offset = samePlace(layout, next, row.top + 20);
    assert.deepEqual(squareAt(next, offset - 20), ['2025-10', 6]);
  });

  it('follows a square when a whole row is added before it in its month', () => {
    const next = layOut(
      months.map((m) => (m.month === '2025-10' ? { ...m, count: 12 } : m)),
      WIDTH,
    );
    assert.deepEqual(squareAt(next, samePlace(layout, next, row.top)), [
      '2025-10',
      6,
    ]);
  });

  it('goes to the next month down when its own is gone', () => {
    const next = layOut(
      months.filter(({ month }) => month !== '2025-10'),
      WIDTH,
    );
    assert.equal(samePlace(layout, next, row.top), next.months[1]?.top);
  });

  it('finds the row with the square at another width', () => {
    const next = layOut(months, 800);
    const offset = samePlace(layout, next, row.top);
    const target = next.rows.find(({ top }) => top === offset);
    assert.ok(target?.type === 'squares');
    assert.equal(target.month, '2025-10');
    assert.ok(target.start <= 3 && target.end > 3);
  });
});

describe('yearMarks', () => {
  it('has each year where it starts, if there is room', () => {
    const years = (barHeight: number) =>
      yearMarks(layout, barHeight).map(({ year }) => year);
    assert.deepEqual(years(800), ['2025', '2024']);
    assert.deepEqual(years(20), ['2025']);
    const [, last] = yearMarks(layout, 800);
    assert.equal(last?.at, (layout.months[2]?.top ?? 0) / layout.height);
  });
});

describe('what was added', () => {
  const latest = [
    { month: '2025-12', count: 3 },
    { month: '2025-11', count: 2 },
    { month: '2025-10', count: 10 },
    { month: '2024-01', count: 1 },
  ];

  it("counts what's more, whatever has gone", () => {
    assert.equal(countAdded(months, latest), 3);
    assert.equal(countAdded(months, months), 0);
  });

  it('is newest in the first month with more', () => {
    assert.equal(newestAdded(months, latest), '2025-11');
    assert.equal(newestAdded(months, months), undefined);
  });
});
