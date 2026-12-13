// Run with `nx test live-events-core` (Node's built-in test runner; Node strips the types).
import { z } from 'zod';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  decodeLiveEvent,
  defineLiveTopics,
  formatSubscription,
  LiveSubscriptionError,
  liveTopic,
  parseSubscription,
  topicChannel,
} from './live-events.ts';

const TOPICS = defineLiveTopics({
  albums: liveTopic('albums', z.object({ albumId: z.string() })),
  album: liveTopic('album', z.object({ itemIds: z.array(z.string()) }), {
    perId: true,
  }),
});

describe('defineLiveTopics', () => {
  it('refuses names that would break channels', () => {
    for (const name of ['a:b', 'a,b', '', '-a', 'a b']) {
      assert.throws(() => defineLiveTopics({ x: liveTopic(name, z.null()) }));
    }
  });

  it('refuses reserved and repeated names', () => {
    assert.throws(() => defineLiveTopics({ x: liveTopic('ping', z.null()) }));
    assert.throws(() => defineLiveTopics({ x: liveTopic('ready', z.null()) }));
    assert.throws(() =>
      defineLiveTopics({
        x: liveTopic('same', z.null()),
        y: liveTopic('same', z.null()),
      }),
    );
  });
});

describe('topicChannel', () => {
  it('names single topics plainly and per-id ones with their id', () => {
    assert.equal(topicChannel({ topic: TOPICS.albums }), 'albums');
    assert.equal(topicChannel({ topic: TOPICS.album, id: 'abc' }), 'album:abc');
  });

  it('encodes ids, so they can hold commas and colons', () => {
    assert.equal(
      topicChannel({ topic: TOPICS.album, id: 'a,b:c' }),
      'album:a%2Cb%3Ac',
    );
  });
});

describe('formatSubscription and parseSubscription', () => {
  it('round-trip, sorted and without repeats', () => {
    const raw = formatSubscription([
      { topic: TOPICS.album, id: 'x,y' },
      { topic: TOPICS.albums },
      { topic: TOPICS.album, id: 'x,y' },
    ]);
    assert.equal(raw, 'album:x%2Cy,albums');
    assert.deepEqual(parseSubscription(TOPICS, raw), [
      { key: 'album', topic: TOPICS.album, id: 'x,y' },
      { key: 'albums', topic: TOPICS.albums },
    ]);
  });

  it('refuses unknown topics and wrong ids', () => {
    for (const raw of ['nope', 'albums:1', 'album', 'album:', 'album:%E0']) {
      assert.throws(
        () => parseSubscription(TOPICS, raw),
        LiveSubscriptionError,
        raw,
      );
    }
  });

  it('refuses nothing, and too much', () => {
    assert.throws(() => parseSubscription(TOPICS, undefined));
    assert.throws(() => parseSubscription(TOPICS, ','));
    assert.throws(() =>
      parseSubscription(TOPICS, 'album:1,album:2,album:3', { maxTopics: 2 }),
    );
  });
});

describe('decodeLiveEvent', () => {
  it("parses a topic's payload with its schema", () => {
    assert.deepEqual(
      decodeLiveEvent(TOPICS, 'album:a%2Cb', '{"itemIds":["1"]}'),
      { topic: 'album', id: 'a,b', data: { itemIds: ['1'] } },
    );
    assert.deepEqual(decodeLiveEvent(TOPICS, 'albums', '{"albumId":"1"}'), {
      topic: 'albums',
      id: undefined,
      data: { albumId: '1' },
    });
  });

  it("ignores what it can't parse", () => {
    assert.equal(decodeLiveEvent(TOPICS, 'ping', ''), null);
    assert.equal(decodeLiveEvent(TOPICS, 'other', '{}'), null);
    assert.equal(decodeLiveEvent(TOPICS, 'albums', 'not json'), null);
    assert.equal(decodeLiveEvent(TOPICS, 'albums', '{"albumId":1}'), null);
  });
});
