// Run with `nx test insights-search` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  fuse,
  type MessageMatch,
  mergeSpans,
  type Position,
  sliceAround,
  type WindowMatch,
} from './fusion.ts';

const at = (minute: number): Position => ({
  createdAt: new Date(Date.UTC(2026, 0, 1, 12, minute)),
  id: minute,
});

function window(
  conversationId: string,
  first: number,
  last: number,
  distance: number,
): WindowMatch {
  return { conversationId, first: at(first), last: at(last), distance };
}

function message(
  conversationId: string,
  minute: number,
  rank: number,
): MessageMatch {
  return {
    messageId: minute,
    conversationId,
    position: at(minute),
    distance: rank / 10,
    rank,
  };
}

describe('mergeSpans', () => {
  it('merges overlapping windows of a conversation and keeps the closest distance', () => {
    const spans = mergeSpans([
      window('a', 7, 16, 0.3),
      window('a', 0, 9, 0.2),
      window('b', 0, 9, 0.25),
      window('a', 30, 39, 0.1),
    ]);
    assert.deepEqual(
      spans.map((s) => [
        s.conversationId,
        s.first.id,
        s.last.id,
        s.distance,
        s.rank,
      ]),
      [
        ['a', 30, 39, 0.1, 1],
        ['a', 0, 16, 0.2, 2],
        ['b', 0, 9, 0.25, 3],
      ],
    );
  });

  it("doesn't merge windows that only follow each other", () => {
    assert.equal(
      mergeSpans([window('a', 0, 9, 0.1), window('a', 10, 19, 0.2)]).length,
      2,
    );
  });
});

describe('fuse', () => {
  it('joins a message inside a span and ranks agreement first', () => {
    const spans = mergeSpans([window('a', 0, 9, 0.1), window('b', 0, 9, 0.2)]);
    const results = fuse(
      [message('c', 5, 1), message('b', 4, 2), message('b', 6, 3)],
      spans,
      10,
    );
    assert.deepEqual(
      results.map((r) =>
        r.kind === 'span'
          ? `span ${r.span.conversationId}${r.message ? ` + ${r.message.messageId}` : ''}`
          : `message ${r.message.conversationId} ${r.message.messageId}`,
      ),
      // b's span has its own rank and message 4's; message 6 is already in it.
      ['span b + 4', 'span a', 'message c 5'],
    );
  });

  it('is either list in its own order when the other is empty', () => {
    const spans = mergeSpans([window('a', 0, 9, 0.2), window('b', 0, 9, 0.1)]);
    assert.deepEqual(
      fuse([], spans, 10).map((r) =>
        r.kind === 'span' ? r.span.conversationId : '',
      ),
      ['b', 'a'],
    );
    assert.deepEqual(
      fuse([message('a', 3, 2), message('a', 1, 1)], [], 10).map(
        (r) => r.message?.messageId,
      ),
      [1, 3],
    );
  });

  it('stops at the limit', () => {
    assert.equal(
      fuse([message('a', 1, 1), message('a', 2, 2)], [], 1).length,
      1,
    );
  });
});

describe('sliceAround', () => {
  const items = Array.from({ length: 30 }, (_, i) => i);

  it('keeps everything when it fits', () => {
    assert.deepEqual(sliceAround([1, 2, 3], 1, 5), [1, 2, 3]);
  });

  it('centres on the index', () => {
    assert.deepEqual(sliceAround(items, 15, 5), [13, 14, 15, 16, 17]);
  });

  it('shifts to stay within the list', () => {
    assert.deepEqual(sliceAround(items, 1, 4), [0, 1, 2, 3]);
    assert.deepEqual(sliceAround(items, 29, 4), [26, 27, 28, 29]);
  });
});
