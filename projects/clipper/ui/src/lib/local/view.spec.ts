import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { LocalCut } from '../providers/clipper-local-provider';

import { localCutsFor, localCutsOf, withLocalCounts } from './view';

function cut(
  id: string,
  game: string | null,
  category: LocalCut['category'],
  from: Partial<Pick<LocalCut, 'originalId' | 'startSec' | 'endSec'>> = {},
): LocalCut {
  return {
    id,
    title: id,
    category,
    game,
    recordedAt: null,
    durationSec: 10,
    thumbnailUrl: null,
    videoUrl: `asset://${id}`,
    originalId: null,
    startSec: 0,
    endSec: 10,
    ...from,
  };
}

const cuts = [
  cut('c', 'Valorant', 'funny'),
  cut('b', 'Overwatch', 'clutch'),
  cut('a', 'Valorant', 'clutch'),
];

describe('localCutsFor', () => {
  it('lists the first page newest first, or oldest first', () => {
    const ids = (view: Parameters<typeof localCutsFor>[1]) =>
      localCutsFor(cuts, view).map((c) => c.id);
    assert.deepEqual(ids({ page: 1, order: 'desc' }), ['c', 'b', 'a']);
    assert.deepEqual(ids({ page: 1, order: 'asc' }), ['a', 'b', 'c']);
    assert.deepEqual(ids({ page: 2, order: 'desc' }), []);
  });

  it('keeps to the game and category, and leaves them out of a search', () => {
    assert.deepEqual(
      localCutsFor(cuts, {
        page: 1,
        order: 'desc',
        game: 'Valorant',
        category: 'clutch',
      }).map((c) => c.id),
      ['a'],
    );
    assert.deepEqual(
      localCutsFor(cuts, { page: 1, order: 'desc', q: 'ace' }),
      [],
    );
  });

  it("leaves them out of what's new, and its counts", () => {
    const view = { page: 1, order: 'desc', isNew: true } as const;
    assert.deepEqual(localCutsFor(cuts, view), []);
    const filters = { games: [], categories: [] };
    assert.equal(withLocalCounts(filters, cuts, view), filters);
  });

  it('leaves the list it was given as it was', () => {
    localCutsFor(cuts, { page: 1, order: 'asc' });
    assert.deepEqual(
      cuts.map((c) => c.id),
      ['c', 'b', 'a'],
    );
  });
});

describe('withLocalCounts', () => {
  it('adds the cuts on the device to the service counts', () => {
    const filters = withLocalCounts(
      {
        games: [{ game: 'Valorant', count: 4 }],
        categories: [{ category: 'clutch', count: 2 }],
      },
      cuts,
      { page: 1, order: 'desc' },
    );
    assert.deepEqual(filters, {
      games: [
        { game: 'Valorant', count: 6 },
        { game: 'Overwatch', count: 1 },
      ],
      categories: [
        { category: 'clutch', count: 4 },
        { category: 'funny', count: 1 },
      ],
    });
  });

  it('counts games within the category picked, and categories within the game', () => {
    const filters = withLocalCounts(null, cuts, {
      page: 1,
      order: 'desc',
      game: 'Valorant',
      category: 'clutch',
    });
    assert.deepEqual(filters, {
      games: [
        { game: 'Overwatch', count: 1 },
        { game: 'Valorant', count: 1 },
      ],
      categories: [
        { category: 'funny', count: 1 },
        { category: 'clutch', count: 1 },
      ],
    });
  });
});

describe('localCutsOf', () => {
  it("draws only the recording's own cuts, in the order they come in it", () => {
    const made = [
      cut('late', 'Valorant', 'funny', {
        originalId: '7',
        startSec: 40,
        endSec: 55,
      }),
      cut('other', 'Valorant', 'funny', {
        originalId: '8',
        startSec: 0,
        endSec: 5,
      }),
      cut('orphan', 'Valorant', 'funny', { originalId: null }),
      cut('early', 'Valorant', 'clutch', {
        originalId: '7',
        startSec: 5,
        endSec: 20,
      }),
    ];
    assert.deepEqual(localCutsOf(made, '7'), [
      { id: 'early', title: 'early', startSec: 5, endSec: 20 },
      { id: 'late', title: 'late', startSec: 40, endSec: 55 },
    ]);
    assert.deepEqual(localCutsOf(made, '9'), []);
  });
});
