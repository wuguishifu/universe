// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  countAdded,
  dateStops,
  type GridSizes,
  heightAt,
  type Layout,
  layOut,
  monthAt,
  newestAdded,
  onlyItems,
  placeAt,
  positionOf,
  rowsBetween,
  samePlace,
  type ShownMonth,
  yearMarks,
  yearsOf,
} from './layout';

const GAP = 4;
const SIZES: GridSizes = {
  gap: GAP,
  headingHeight: 72,
  firstHeadingHeight: 40,
  columnsFor: (width) => (width < 576 ? 3 : 5),
};
/** Three columns of 100. */
const WIDTH = 300 + 2 * GAP;
const layOutAt = (months: readonly ShownMonth[], width = WIDTH) =>
  layOut(months, width, SIZES);

const months = [
  { month: '2025-12', count: 4 },
  { month: '2025-10', count: 9 },
  { month: '2024-01', count: 1 },
];

const layout = layOutAt(months);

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
    assert.equal(layOutAt([]).height, 0);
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
    const next = layOutAt([{ month: '2026-01', count: 5 }, ...months]);
    const offset = samePlace(layout, next, row.top + 20);
    assert.deepEqual(squareAt(next, offset - 20), ['2025-10', 6]);
  });

  it('follows a square when a whole row is added before it in its month', () => {
    const next = layOutAt(
      months.map((m) => (m.month === '2025-10' ? { ...m, count: 12 } : m)),
    );
    assert.deepEqual(squareAt(next, samePlace(layout, next, row.top)), [
      '2025-10',
      6,
    ]);
  });

  it('goes to the next month down when its own is gone', () => {
    const next = layOutAt(months.filter(({ month }) => month !== '2025-10'));
    assert.equal(samePlace(layout, next, row.top), next.months[1]?.top);
  });

  it('stays as far down when there was nothing before', () => {
    assert.equal(samePlace(layOutAt([]), layout, 250), 250);
  });

  it('finds the row with the square at another width', () => {
    const next = layOutAt(months, 800);
    const offset = samePlace(layout, next, row.top);
    const target = next.rows.find(({ top }) => Math.abs(top - offset) < 0.001);
    assert.ok(target?.type === 'squares');
    assert.equal(target.month, '2025-10');
    assert.ok(target.start <= 3 && target.end > 3);
  });
});

describe('samePlace, knowing which squares they are', () => {
  const ids = (numbers: number[]) =>
    numbers.map((n) => ({ id: String(n), canDelete: true }));
  const month = (numbers: number[]) => [
    { month: '2025-10', count: numbers.length, ids: ids(numbers) },
  ];
  const all = Array.from({ length: 30 }, (_, i) => i);
  const before = layOutAt(month(all));
  // Squares 12, 13, and 14.
  const row = before.rows.find((r) => r.type === 'squares' && r.start === 12);
  assert.ok(row);
  const rowNow = (left: number[]) => {
    const next = layOutAt(month(left));
    const offset = samePlace(before, next, row.top + 7) - 7;
    return next.rows.find(({ top }) => top === offset);
  };

  it('stays when squares after it go', () => {
    const now = rowNow(all.filter((n) => n < 18));
    assert.ok(now?.type === 'squares');
    assert.equal(now.start, 12);
  });

  it('moves up with rows that go before it', () => {
    const now = rowNow(all.filter((n) => n >= 6));
    assert.ok(now?.type === 'squares');
    assert.equal(now.start, 6);
  });

  it('stays in its row when one before it goes', () => {
    const now = rowNow(all.filter((n) => n !== 2));
    assert.ok(now?.type === 'squares');
    assert.equal(now.start, 12);
  });

  it('goes by the nearest left when its own go', () => {
    const next = layOutAt(month(all.filter((n) => n < 12 || n > 14)));
    // Square 15 was a row down, and has moved up into this one.
    assert.equal(
      samePlace(before, next, row.top),
      row.top - (before.size + GAP),
    );
  });
});

describe('heightAt', () => {
  it('is as tall as it lays out', () => {
    for (const width of [WIDTH, 700, 1300]) {
      const { height } = layOutAt(months, width);
      assert.ok(Math.abs(heightAt(months, width, SIZES) - height) < 0.001);
    }
  });
});

describe('yearMarks', () => {
  it('has each year where it starts, if there is room', () => {
    const range = layout.height - 100;
    const years = (barHeight: number) =>
      yearMarks(layout, range, barHeight).map(({ year }) => year);
    assert.deepEqual(years(800), ['2025', '2024']);
    assert.deepEqual(years(20), ['2025']);
    const [, last] = yearMarks(layout, 1000, 800);
    assert.equal(last?.at, (layout.months[2]?.top ?? 0) / 1000);
    // It can't scroll as far as this one.
    assert.equal(yearMarks(layout, 300, 800)[1]?.at, 1);
  });
});

describe('dateStops', () => {
  // Two months with a square each, between two with thousands.
  const uneven = layOutAt([
    { month: '2025-12', count: 9000 },
    { month: '2025-10', count: 1 },
    { month: '2024-01', count: 1 },
    { month: '2023-05', count: 9000 },
  ]);
  const range = uneven.height - 800;

  it('keeps small months apart, in order, on the bar', () => {
    const at = dateStops(uneven, range, 0.01).map((stop) => stop.at);
    assert.equal(at[0], 0);
    for (const [i, here] of at.entries()) {
      const above = at[i - 1];
      if (above !== undefined) assert.ok(here - above >= 0.01 - 1e-9);
    }
    assert.ok((at.at(-1) ?? 2) <= 1);
    // The big ones still have most of it.
    assert.ok((at[1] ?? 0) > 0.45);
  });

  it('fits more months than there is room for', () => {
    const many = layOutAt(
      Array.from({ length: 300 }, (_, i) => ({
        month: `${2025 - Math.floor(i / 12)}-${String(12 - (i % 12)).padStart(2, '0')}`,
        count: 1,
      })),
    );
    const at = dateStops(many, many.height, 0.01).map((stop) => stop.at);
    assert.ok(at.every((here, i) => i === 0 || here > (at[i - 1] ?? 0)));
    assert.ok((at.at(-1) ?? 2) <= 1);
  });

  it('has the first of each year with room for its name', () => {
    const stops = dateStops(uneven, range, 0.01);
    assert.deepEqual(
      yearsOf(stops, 0).map(({ year, month }) => [year, month.month]),
      [
        ['2025', '2025-12'],
        ['2024', '2024-01'],
        ['2023', '2023-05'],
      ],
    );
    assert.deepEqual(
      yearsOf(stops, 0.05).map(({ year }) => year),
      ['2025', '2024'],
    );
  });
});

describe('a square among all of them', () => {
  const shown: ShownMonth[] = [
    { month: '2025-12', count: 2 },
    {
      month: '2025-10',
      count: 2,
      ids: ['a', 'b'].map((id) => ({ id, canDelete: true })),
    },
  ];

  it('is found by its position', () => {
    assert.deepEqual(placeAt(shown, 1), { month: shown[0], place: 1 });
    assert.deepEqual(placeAt(shown, 2), { month: shown[1], place: 0 });
    assert.equal(placeAt(shown, 4), undefined);
    assert.equal(placeAt(shown, -1), undefined);
  });

  it('has the position it is found by', () => {
    assert.equal(positionOf(shown, 'b'), 3);
    assert.equal(positionOf(shown, 'c'), undefined);
  });
});

describe('only the items', () => {
  const group = { id: 'group', canDelete: false, selectable: false as const };
  const latest = [
    { month: '2025-12', count: 3, others: ['other'] },
    { month: '2025-10', count: 3, others: ['group'] },
    { month: '2024-01', count: 1 },
  ];
  const ids = [
    { id: 'a', canDelete: true },
    group,
    { id: 'b', canDelete: true },
  ];

  it("leaves the app's own squares out, known or not", () => {
    const shown: ShownMonth[] = [
      { month: '2025-12', count: 3 },
      { month: '2025-10', count: 3, ids },
      { month: '2024-01', count: 1 },
    ];
    const items = onlyItems(shown, latest);
    assert.deepEqual(
      items.map(({ count }) => count),
      [2, 2, 1],
    );
    assert.equal(positionOf(items, 'b'), 3);
    assert.equal(positionOf(items, 'group'), undefined);
  });

  it('leaves them out when the count is behind', () => {
    const [items] = onlyItems([{ month: '2025-10', count: 2, ids }], latest);
    assert.deepEqual(
      items?.ids?.map(({ id }) => id),
      ['a', 'b'],
    );
  });

  it('counts what a month has now until it loads, not what it showed', () => {
    const now = [{ month: '2025-10', count: 4, others: ['group', 'new'] }];
    assert.deepEqual(onlyItems([{ month: '2025-10', count: 3 }], now), [
      { month: '2025-10', count: 2 },
    ]);
  });

  it('has as many before and after a month loads', () => {
    const before = onlyItems([{ month: '2025-10', count: 3 }], latest);
    const after = onlyItems([{ month: '2025-10', count: 3, ids }], latest);
    assert.equal(before[0]?.count, after[0]?.count);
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
