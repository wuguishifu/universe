// Run with `nx test live-events-nest` (Node's built-in test runner, with SWC for the decorators).
import type { MessageEvent } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { defineLiveTopics, liveTopic } from '@libs/live-events-core';

import { LiveEventsService } from './live-events.service';

const TOPICS = defineLiveTopics({
  albums: liveTopic('albums', z.object({ albumId: z.string() })),
  album: liveTopic('album', z.object({ count: z.number() }), { perId: true }),
});

/** Everything a stream sends until it ends, or until `stopAfter` events. */
function collect(
  stream: ReturnType<LiveEventsService['stream']>,
  stopAfter = Infinity,
): Promise<MessageEvent[]> {
  return new Promise((resolve, reject) => {
    const events: MessageEvent[] = [];
    const subscription = stream.subscribe({
      next: (event) => {
        events.push(event);
        if (events.length >= stopAfter) {
          subscription.unsubscribe();
          resolve(events);
        }
      },
      error: reject,
      complete: () => resolve(events),
    });
  });
}

describe('LiveEventsService', () => {
  it('sends ready first, then only the channels asked for, as JSON', async () => {
    const service = new LiveEventsService({ pingIntervalMs: 60_000 });
    const events = collect(
      service.stream([{ topic: TOPICS.album, id: 'a' }]),
      3,
    );
    service.publish({ topic: TOPICS.album, id: 'b' }, { count: 0 });
    service.publish({ topic: TOPICS.albums }, { albumId: 'a' });
    service.publish({ topic: TOPICS.album, id: 'a' }, { count: 1 });
    service.publish({ topic: TOPICS.album, id: 'a' }, { count: 2 });
    assert.deepEqual(await events, [
      { type: 'ready', data: '' },
      { type: 'album:a', data: '{"count":1}' },
      { type: 'album:a', data: '{"count":2}' },
    ]);
    service.onModuleDestroy();
  });

  it('pings', async () => {
    const service = new LiveEventsService({ pingIntervalMs: 5 });
    const events = await collect(service.stream([{ topic: TOPICS.albums }]), 3);
    assert.deepEqual(
      events.map((event) => event.type),
      ['ready', 'ping', 'ping'],
    );
    service.onModuleDestroy();
  });

  it('ends a stream at `until`, and every stream on shutdown', async () => {
    const service = new LiveEventsService({});
    const expiring = await collect(
      service.stream([{ topic: TOPICS.albums }], { until: Date.now() + 10 }),
    );
    assert.deepEqual(expiring, [{ type: 'ready', data: '' }]);

    const open = collect(service.stream([{ topic: TOPICS.albums }]));
    service.onModuleDestroy();
    assert.deepEqual(await open, [{ type: 'ready', data: '' }]);
  });

  it("doesn't end at once for an `until` past the longest timer", async () => {
    const service = new LiveEventsService({ pingIntervalMs: 5 });
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    const events = await collect(
      service.stream([{ topic: TOPICS.albums }], {
        until: Date.now() + thirtyDays,
      }),
      3,
    );
    assert.deepEqual(
      events.map((event) => event.type),
      ['ready', 'ping', 'ping'],
    );
    service.onModuleDestroy();
  });

  it('drops a payload its schema refuses instead of throwing', async () => {
    const service = new LiveEventsService({});
    const events = collect(service.stream([{ topic: TOPICS.albums }]), 2);
    // @ts-expect-error: the wrong payload, as a caller that got around the types would send it.
    service.publish({ topic: TOPICS.albums }, { albumId: 1 });
    service.publish({ topic: TOPICS.albums }, { albumId: '1' });
    assert.deepEqual(await events, [
      { type: 'ready', data: '' },
      { type: 'albums', data: '{"albumId":"1"}' },
    ]);
    service.onModuleDestroy();
  });

  it('turns a bad subscription into a 400', () => {
    const service = new LiveEventsService({ maxTopics: 1 });
    assert.throws(() => service.parse(TOPICS, 'nope'), BadRequestException);
    assert.throws(
      () => service.parse(TOPICS, 'album:1,album:2'),
      BadRequestException,
    );
    assert.deepEqual(service.parse(TOPICS, 'album:1'), [
      { key: 'album', topic: TOPICS.album, id: '1' },
    ]);
  });
});
