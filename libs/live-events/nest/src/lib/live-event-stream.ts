import type { MessageEvent } from '@nestjs/common';
import {
  filter,
  interval,
  map,
  merge,
  type Observable,
  of,
  takeUntil,
  timer,
} from 'rxjs';

import { LIVE_PING_EVENT, LIVE_READY_EVENT } from '@libs/live-events-core';

/** An event as published: the channel it goes out on, and its payload, already parsed. */
export type PublishedLiveEvent = { channel: string; data: unknown };

/** Proxies tend to drop a connection that's been quiet for a minute. */
export const DEFAULT_PING_INTERVAL_MS = 25_000;

export type LiveEventStreamOptions = {
  pingIntervalMs?: number;
  /**
   * When to end the stream, e.g. when the token it was opened with expires. The client reconnects
   * with a fresh one, so the server checks the caller again at least this often.
   */
  until?: Date | number;
};

/**
 * One client's stream: `LIVE_READY_EVENT` first, then the events on `channels` as they're
 * published, with a ping every `pingIntervalMs`. Each event's `data` is its payload as JSON.
 *
 * It listens to `events$` before it sends ready (merge subscribes in order), so a client that
 * refetches on ready can't miss an event published in between.
 */
export function liveEventStream(
  events$: Observable<PublishedLiveEvent>,
  channels: Iterable<string>,
  {
    pingIntervalMs = DEFAULT_PING_INTERVAL_MS,
    until,
  }: LiveEventStreamOptions = {},
): Observable<MessageEvent> {
  const wanted = new Set(channels);
  const stream = merge(
    events$.pipe(
      filter((event) => wanted.has(event.channel)),
      // Serialized here: Nest would write a string payload as is, not as JSON.
      map((event) => ({
        type: event.channel,
        data: JSON.stringify(event.data),
      })),
    ),
    of({ type: LIVE_READY_EVENT, data: '' }),
    interval(pingIntervalMs).pipe(
      map(() => ({ type: LIVE_PING_EVENT, data: '' })),
    ),
  );
  if (until === undefined) return stream;
  // Timers clamp a longer delay to 1ms, which would end the stream at once. A stream that runs
  // to the cap just ends there, and the client reconnects.
  const delay = Math.min(new Date(until).getTime() - Date.now(), MAX_TIMER_MS);
  return stream.pipe(takeUntil(timer(Math.max(delay, 0))));
}

/** The longest delay setTimeout takes (2^31 - 1 ms, about 24.8 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;
