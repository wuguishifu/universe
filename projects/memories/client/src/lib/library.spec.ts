// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { byMonth } from './library';

describe('byMonth', () => {
  it('groups neighbors taken in the same month, and keeps their order', () => {
    const at = (year: number, month: number, day: number) => ({
      takenAt: new Date(year, month - 1, day, 12).getTime(),
    });
    const items = [
      at(2026, 1, 31),
      at(2026, 1, 1),
      at(2025, 12, 31),
      at(2025, 1, 5),
    ];
    const dateOf = (item: { takenAt: number }) => item.takenAt;
    assert.deepEqual(
      byMonth(items, dateOf).map((month) => [month.key, month.items.length]),
      [
        ['2026-1', 2],
        ['2025-12', 1],
        ['2025-1', 1],
      ],
    );
    assert.deepEqual(
      byMonth(items, dateOf).flatMap((month) => month.items),
      items,
    );
    assert.deepEqual(
      byMonth([], () => 0),
      [],
    );
  });
});
