// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { TimelinePage } from '@libs/photos-library-client';

import { contentsOf, squaresOf } from './page';

const item = (id: string) => ({
  id,
  albumId: null,
  name: `${id}.jpg`,
  kind: 'photo' as const,
  isLivePhoto: false,
  takenAt: 0,
  width: null,
  height: null,
  durationMs: null,
  thumb: null,
  hover: null,
  canDelete: true,
});
const page: TimelinePage<{ id: string }> = {
  items: [item('a'), item('b')],
  order: [
    { type: 'item', itemId: 'a' },
    { type: 'other', other: { id: 'group' } },
    { type: 'item', itemId: 'b' },
  ],
  page: 1,
  pageSize: 60,
  pageCount: 1,
  total: 3,
};

describe('squaresOf', () => {
  it("has the app's own squares among the items, which can't be selected", () => {
    assert.deepEqual(
      squaresOf(page).map(({ id, selectable }) => [id, selectable]),
      [
        ['a', undefined],
        ['group', false],
        ['b', undefined],
      ],
    );
    assert.equal(squaresOf(page), squaresOf(page));
  });

  it("is a page's items when that's all it has", () => {
    const { order: _, ...items } = page;
    assert.deepEqual(
      squaresOf(items).map(({ id }) => id),
      ['a', 'b'],
    );
  });
});

describe('contentsOf', () => {
  it('leaves out items the page has lost', () => {
    const left = { ...page, items: [item('b')] };
    assert.deepEqual(
      contentsOf(left).map((square) =>
        square.type === 'item' ? square.item.id : square.other.id,
      ),
      ['group', 'b'],
    );
  });
});
