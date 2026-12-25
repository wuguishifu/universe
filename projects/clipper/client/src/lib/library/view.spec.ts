// Run with `nx test clipper-client` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { LibraryCut } from '@projects/clipper-contracts';

import {
  cutsOfPages,
  libraryHref,
  normalizeView,
  pageLinks,
  parseLibraryView,
  parsePage,
  parseSearch,
} from './view.ts';

describe('parsePage', () => {
  it('reads a whole page number', () => {
    assert.equal(parsePage('7'), 7);
  });

  it('falls back to the first page for anything else', () => {
    for (const value of [null, '', '0', '-2', '1.5', 'abc', '1e400']) {
      assert.equal(parsePage(value), 1, String(value));
    }
  });
});

describe('parseLibraryView', () => {
  it('defaults to the first page of everything, newest first', () => {
    assert.deepEqual(parseLibraryView(new URLSearchParams()), {
      page: 1,
      game: undefined,
      category: undefined,
      order: 'desc',
      q: undefined,
      exact: undefined,
    });
  });

  it('reads the filters, the order and the page', () => {
    assert.deepEqual(
      parseLibraryView(
        new URLSearchParams(
          'game=Rocket+League&category=clutch&sort=oldest&page=3',
        ),
      ),
      {
        page: 3,
        game: 'Rocket League',
        category: 'clutch',
        order: 'asc',
        q: undefined,
        exact: undefined,
      },
    );
  });

  it('reads a search, trimmed', () => {
    assert.equal(
      parseLibraryView(new URLSearchParams('q=++that+bridge++')).q,
      'that bridge',
    );
  });

  it('treats an empty filter or an unknown sort as none', () => {
    assert.deepEqual(
      parseLibraryView(new URLSearchParams('game=&category=&sort=sideways')),
      {
        page: 1,
        game: undefined,
        category: undefined,
        order: 'desc',
        q: undefined,
        exact: undefined,
      },
    );
  });
});

describe('parseSearch', () => {
  it('treats a blank search as none', () => {
    for (const value of [null, undefined, '', '   ']) {
      assert.equal(parseSearch(value), undefined, String(value));
    }
  });

  it('cuts a long search to what the service takes', () => {
    assert.equal(parseSearch('a'.repeat(500))?.length, 200);
  });
});

describe('normalizeView', () => {
  it('shows a search on its one page', () => {
    assert.equal(
      normalizeView({ page: 4, order: 'desc', q: 'bridge' }).page,
      1,
    );
  });

  it('keeps a page past the end for later, and caps it once the count is known', () => {
    assert.equal(normalizeView({ page: 9, order: 'desc' }).page, 9);
    assert.equal(normalizeView({ page: 9, order: 'desc' }, 3).page, 3);
  });
});

describe('libraryHref', () => {
  it('leaves the defaults out', () => {
    assert.equal(libraryHref('/', { page: 1, order: 'desc' }), '/');
  });

  it('leaves out exact without a search, since only a search can be exact', () => {
    assert.equal(
      libraryHref('/', { page: 1, order: 'desc', exact: true }),
      '/',
    );
  });

  it('round-trips through parseLibraryView', () => {
    const view = {
      page: 2,
      game: 'Counter-Strike & co',
      category: 'fail',
      order: 'asc' as const,
      q: 'that bridge',
      exact: true,
    };
    const href = libraryHref('/', view);
    assert.equal(
      href,
      '/?q=that+bridge&exact=1&game=Counter-Strike+%26+co&category=fail&sort=oldest&page=2',
    );
    assert.deepEqual(
      parseLibraryView(new URLSearchParams(href.split('?')[1])),
      view,
    );
  });
});

describe('pageLinks', () => {
  it('shows every page when there are few', () => {
    assert.deepEqual(pageLinks(1, 1), [1]);
    assert.deepEqual(pageLinks(2, 3), [1, 2, 3]);
  });

  it('keeps the first and last pages and the neighbours of the current one', () => {
    assert.deepEqual(pageLinks(8, 42), [
      1,
      'ellipsis',
      7,
      8,
      9,
      'ellipsis',
      42,
    ]);
  });

  it('shows a single missing page rather than an ellipsis', () => {
    assert.deepEqual(pageLinks(3, 42), [1, 2, 3, 4, 'ellipsis', 42]);
    assert.deepEqual(pageLinks(40, 42), [1, 'ellipsis', 39, 40, 41, 42]);
  });

  it('starts and ends at the edges', () => {
    assert.deepEqual(pageLinks(1, 42), [1, 2, 'ellipsis', 42]);
    assert.deepEqual(pageLinks(42, 42), [1, 'ellipsis', 41, 42]);
  });
});

describe('normalizeView', () => {
  it('keeps a view that can be shown', () => {
    const view = {
      page: 2,
      game: 'x',
      category: 'clutch',
      order: 'asc' as const,
    };
    assert.deepEqual(normalizeView(view, 3), view);
  });

  it("drops a category that isn't one, from the first page", () => {
    assert.deepEqual(
      normalizeView({ page: 4, category: 'nope', order: 'desc' }),
      { page: 1, order: 'desc' },
    );
  });

  it('goes to the last page from past the end', () => {
    assert.deepEqual(normalizeView({ page: 9, order: 'desc' }, 3), {
      page: 3,
      order: 'desc',
      category: undefined,
    });
  });

  it("leaves the page alone while there's nothing to count", () => {
    assert.equal(normalizeView({ page: 9, order: 'desc' }, 0).page, 9);
    assert.equal(normalizeView({ page: 9, order: 'desc' }).page, 9);
  });
});

describe('cutsOfPages', () => {
  const cut = (cutId: string): LibraryCut => ({
    cutId,
    title: cutId,
    category: 'funny',
    game: null,
    recordedAt: null,
    durationSec: null,
    visibility: 'private',
    visibilityVersion: 0,
    thumbnailUrl: '',
    index: 'ready',
    match: null,
  });
  const page = (...ids: string[]) => ({
    total: 4,
    pageCount: 2,
    cuts: ids.map(cut),
  });

  it('lists a cut that moved onto the next page once', () => {
    const cuts = cutsOfPages([page('a', 'b'), page('b', 'c')]);
    assert.deepEqual(
      cuts.map(({ cutId }) => cutId),
      ['a', 'b', 'c'],
    );
  });
});
