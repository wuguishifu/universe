// Run with `nx test live-events-web` (Node's built-in test runner, with SWC).
import { z } from 'zod';

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { defineLiveTopics, liveTopic } from '@libs/live-events-core';

import {
  type LiveConnectionStatus,
  LiveStreamResponseError,
  subscribeLiveEvents,
} from './subscribe-live-events';

const TOPICS = defineLiveTopics({
  album: liveTopic('album', z.object({ count: z.number() }), { perId: true }),
});

/** A page's visibility, which the subscription and fetchEventSource read off `document`. */
class FakeDocument extends EventTarget {
  visibilityState: 'visible' | 'hidden' = 'visible';

  set(state: 'visible' | 'hidden') {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

type Stream = {
  url: string;
  authorization: string | null;
  send: (event: string, data?: string) => void;
  close: () => void;
};

/** A fake server: each request answers `status`, or with an event stream the test drives. */
function fakeServer() {
  const streams: Stream[] = [];
  const server = {
    status: 200,
    requests: 0,
    streams,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      server.requests++;
      if (server.status !== 200) {
        return Promise.resolve(new Response('nope', { status: server.status }));
      }
      const encoder = new TextEncoder();
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start: (c) => {
          controller = c;
        },
      });
      init?.signal?.addEventListener('abort', () => {
        try {
          controller.error(new DOMException('Aborted', 'AbortError'));
        } catch {
          // Already closed.
        }
      });
      const headers = new Headers(init?.headers);
      streams.push({
        url: String(input),
        authorization: headers.get('authorization'),
        send: (event, data = '') =>
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${data}\n\n`),
          ),
        close: () => controller.close(),
      });
      return Promise.resolve(
        new Response(body, {
          headers: { 'content-type': 'text/event-stream' },
        }),
      );
    },
  };
  return server;
}

const ignore = () => undefined;

async function until(condition: () => boolean, message = 'condition') {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe('subscribeLiveEvents', () => {
  let doc: FakeDocument;
  const saved = {
    document: Reflect.get(globalThis, 'document'),
    window: Reflect.get(globalThis, 'window'),
  };

  before(() => {
    // fetchEventSource reaches for window's timers.
    Reflect.set(globalThis, 'window', globalThis);
  });
  beforeEach(() => {
    doc = new FakeDocument();
    Reflect.set(globalThis, 'document', doc);
  });
  // Not after each test: each one's subscription stops after it, and stopping uses them.
  after(() => {
    Reflect.set(globalThis, 'document', saved.document);
    Reflect.set(globalThis, 'window', saved.window);
  });

  it('subscribes with a fresh token each time, and reconnects when the server ends it', async (t) => {
    const server = fakeServer();
    const events: unknown[] = [];
    const statuses: LiveConnectionStatus[] = [];
    let readies = 0;
    let tokens = 0;
    const stop = subscribeLiveEvents({
      url: 'https://api.example.com/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a,1' }],
      getToken: () => Promise.resolve(`token-${++tokens}`),
      onEvent: (event) => events.push(event),
      onReady: () => readies++,
      onStatus: (status) => statuses.push(status),
      // Ended at once below, but standing in for a stream that ran its token's life.
      minHealthyMs: 0,
      fetch: server.fetch,
    });
    t.after(stop);

    await until(() => server.streams.length === 1, 'the first stream');
    const [first] = server.streams;
    assert.equal(
      first?.url,
      'https://api.example.com/events?topics=album%3Aa%252C1',
    );
    assert.equal(first?.authorization, 'Bearer token-1');
    first?.send('ready');
    first?.send('ping');
    first?.send('album:a%2C1', '{"count":1}');
    first?.send('album:other', '{"count":2}');
    await until(() => events.length === 1, 'an event');
    assert.deepEqual(events, [
      { topic: 'album', id: 'a,1', data: { count: 1 } },
    ]);
    assert.equal(readies, 1);

    // The token it was opened with expired.
    first?.close();
    await until(() => server.streams.length === 2, 'a reconnect');
    assert.equal(server.streams[1]?.authorization, 'Bearer token-2');
    server.streams[1]?.send('ready');
    await until(() => readies === 2, 'ready again');
    assert.deepEqual(statuses, ['connecting', 'live', 'connecting', 'live']);
  });

  it('retries a failed connection, and reports it', async (t) => {
    const server = fakeServer();
    server.status = 401;
    const errors: unknown[] = [];
    const stop = subscribeLiveEvents({
      url: '/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a' }],
      onEvent: ignore,
      onError: (error) => errors.push(error),
      retryMs: 1,
      maxRetryMs: 4,
      fetch: server.fetch,
    });
    t.after(stop);
    await until(() => server.requests >= 3, 'retries');
    assert.ok(errors[0] instanceof LiveStreamResponseError);
    assert.equal(errors[0].status, 401);

    server.status = 200;
    await until(() => server.streams.length === 1, 'a stream once it works');
  });

  it('backs off from a stream the server ends straight after ready', async (t) => {
    const server = fakeServer();
    const stop = subscribeLiveEvents({
      url: '/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a' }],
      onEvent: ignore,
      minHealthyMs: 1_000,
      retryMs: 200,
      fetch: server.fetch,
    });
    t.after(stop);
    await until(() => server.streams.length === 1, 'the first stream');
    server.streams[0]?.send('ready');
    server.streams[0]?.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(server.streams.length, 1, 'reconnected without waiting');
    await until(() => server.streams.length === 2, 'a delayed reconnect');
  });

  it('reports a callback that throws, and keeps the stream', async (t) => {
    const server = fakeServer();
    const errors: unknown[] = [];
    const stop = subscribeLiveEvents({
      url: '/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a' }],
      onReady: () => {
        throw new Error('ready broke');
      },
      onEvent: () => {
        throw new Error('event broke');
      },
      onError: (error) => errors.push(error),
      fetch: server.fetch,
    });
    t.after(stop);
    await until(() => server.streams.length === 1, 'the first stream');
    server.streams[0]?.send('ready');
    server.streams[0]?.send('album:a', '{"count":1}');
    await until(() => errors.length === 2, 'both errors');
    assert.deepEqual(
      errors.map((error) => (error instanceof Error ? error.message : error)),
      ['ready broke', 'event broke'],
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(server.streams.length, 1);
  });

  it('reconnects a stream that goes quiet', async (t) => {
    const server = fakeServer();
    const stop = subscribeLiveEvents({
      url: '/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a' }],
      onEvent: ignore,
      staleAfterMs: 30,
      fetch: server.fetch,
    });
    t.after(stop);
    await until(() => server.streams.length === 1, 'the first stream');
    server.streams[0]?.send('ready');
    await until(() => server.streams.length === 2, 'a reconnect');
  });

  it('closes while the page is hidden and reopens when it is shown', async (t) => {
    const server = fakeServer();
    const statuses: LiveConnectionStatus[] = [];
    const stop = subscribeLiveEvents({
      url: '/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a' }],
      onEvent: ignore,
      onStatus: (status) => statuses.push(status),
      fetch: server.fetch,
    });
    t.after(stop);
    await until(() => server.streams.length === 1, 'the first stream');
    server.streams[0]?.send('ready');
    await until(() => statuses.includes('live'), 'live');

    doc.set('hidden');
    await until(() => statuses.at(-1) === 'paused', 'paused');
    assert.equal(server.streams.length, 1);

    doc.set('visible');
    await until(() => server.streams.length === 2, 'reopened');
  });

  it('stops for good', async (t) => {
    const server = fakeServer();
    const stop = subscribeLiveEvents({
      url: '/events',
      topics: TOPICS,
      subscription: [{ topic: TOPICS.album, id: 'a' }],
      onEvent: ignore,
      retryMs: 1,
      fetch: server.fetch,
    });
    t.after(stop);
    await until(() => server.streams.length === 1, 'the first stream');
    stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(server.requests, 1);
  });
});
