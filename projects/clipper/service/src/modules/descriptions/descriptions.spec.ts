// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  hashDocument,
  MAX_DESCRIPTION_LENGTH,
  parseDescription,
  searchDocument,
} from './describe-prompt.ts';
import { spreadSample } from './sample.ts';

describe('parseDescription', () => {
  it('reads and trims the description', () => {
    assert.equal(
      parseDescription('{"description":" Falls off. "}'),
      'Falls off.',
    );
  });

  it('takes nothing else for one', () => {
    for (const answer of [
      '',
      'null',
      '[]',
      '{}',
      '{"description":" "}',
      '{"description":3}',
    ]) {
      assert.equal(parseDescription(answer), null, answer);
    }
  });

  it('cuts one that runs on', () => {
    const long = JSON.stringify({ description: 'a'.repeat(5000) });
    assert.equal(parseDescription(long)?.length, MAX_DESCRIPTION_LENGTH);
  });
});

describe('searchDocument', () => {
  it('has the game, title and description, and leaves out an unknown game', () => {
    const parts = { title: 'Oops', description: 'Falls off.' };
    assert.equal(
      searchDocument({ ...parts, game: 'Peak' }),
      'Game: Peak\nTitle: Oops\nFalls off.',
    );
    assert.equal(
      searchDocument({ ...parts, game: null }),
      'Title: Oops\nFalls off.',
    );
  });

  it('hashes differently after a rename', () => {
    const parts = { game: null, description: 'Falls off.' };
    assert.notEqual(
      hashDocument(searchDocument({ ...parts, title: 'a' })),
      hashDocument(searchDocument({ ...parts, title: 'b' })),
    );
  });
});

describe('spreadSample', () => {
  const cut = (cutId: string, game: string | null, byHand = false) => ({
    cutId,
    game,
    byHand,
  });

  it('takes from every game, and from cuts made by hand, before going back for more', () => {
    const cuts = [
      cut('a1', 'A'),
      cut('a2', 'A'),
      cut('a3', 'A'),
      cut('b1', 'B'),
      cut('a4', 'A', true),
    ];
    assert.deepEqual(spreadSample(cuts, 3), ['a1', 'b1', 'a4']);
    assert.deepEqual(spreadSample(cuts, 4), ['a1', 'b1', 'a4', 'a2']);
  });

  it('takes them all when there are fewer than the limit', () => {
    assert.deepEqual(spreadSample([cut('a', null), cut('b', null)], Infinity), [
      'a',
      'b',
    ]);
    assert.deepEqual(spreadSample([], 5), []);
  });
});
