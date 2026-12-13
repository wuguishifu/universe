import {
  type EventSourceMessage,
  fetchEventSource,
} from '@microsoft/fetch-event-source';

import {
  decodeLiveEvent,
  formatSubscription,
  LIVE_READY_EVENT,
  type LiveEvent,
  type LiveTopicMap,
  type LiveTopicRefOf,
  topicChannel,
} from '@libs/live-events-core';

/**
 * - `connecting`: opening the stream, or waiting to try again.
 * - `live`: the server is listening; events arrive as they happen.
 * - `paused`: the page is hidden, so the stream is closed until it's shown again.
 */
export type LiveConnectionStatus = 'connecting' | 'live' | 'paused';

export type SubscribeLiveEventsOptions<M extends LiveTopicMap> = {
  /** The server's stream route. The subscription goes on as its `topics` query parameter. */
  url: string;
  /** The project's topics, from its contracts lib. */
  topics: M;
  subscription: readonly LiveTopicRefOf<M>[];
  /**
   * The bearer token to open the stream with, read again for every connection, so a token that's
   * been refreshed meanwhile is the one sent. Leave it out for a stream without auth.
   */
  getToken?: () =>
    string | null | undefined | Promise<string | null | undefined>;
  onEvent: (event: LiveEvent<M>) => void;
  /**
   * Called each time a stream is open and the server is listening, the first time and after every
   * reconnect. Events sent while the client was away are gone, so refetch whatever they cover.
   */
  onReady?: () => void;
  onStatus?: (status: LiveConnectionStatus) => void;
  /** A connection that failed. It's retried by itself; this is for logging. */
  onError?: (error: unknown) => void;
  /** Close the stream while the page is hidden, and reopen it when it's shown. Default true. */
  pauseWhenHidden?: boolean;
  /** Reconnect when nothing (not even a ping) arrives for this long. Default 90 seconds. */
  staleAfterMs?: number;
  /** The first retry's delay, doubling with each failure in a row up to `maxRetryMs`. Default 1s. */
  retryMs?: number;
  /** Default 30 seconds. */
  maxRetryMs?: number;
  /**
   * How long a stream has to stay open after it's ready to count as having worked. One the server
   * ends sooner is retried with a delay, like a failure. Default 10 seconds.
   */
  minHealthyMs?: number;
  fetch?: typeof fetch;
};

/** A response that isn't an event stream, e.g. a 401 for an expired token. */
export class LiveStreamResponseError extends Error {
  override readonly name = 'LiveStreamResponseError';

  constructor(readonly status: number) {
    super(`The live event stream answered ${status}`);
  }
}

/** The server ended the stream (as it does when the token it was opened with expires). */
class StreamClosed extends Error {}

/**
 * Keeps a live event stream open until the returned function is called: reconnects whenever it
 * drops, waits longer after each failure in a row, and closes while the page is hidden.
 *
 * fetchEventSource retries with the headers it started with, so every retry here is a new call
 * instead, which reads `getToken` again.
 */
export function subscribeLiveEvents<M extends LiveTopicMap>(
  options: SubscribeLiveEventsOptions<M>,
): () => void {
  const {
    topics,
    getToken,
    pauseWhenHidden = true,
    staleAfterMs = 90_000,
    retryMs = 1_000,
    maxRetryMs = 30_000,
    minHealthyMs = 10_000,
  } = options;
  const url = withTopics(options.url, formatSubscription(options.subscription));
  /** The server only sends these, but anything else is dropped here too. */
  const channels = new Set(options.subscription.map(topicChannel));
  const doc = pauseWhenHidden ? globalThis.document : undefined;
  const isHidden = () => doc?.visibilityState === 'hidden';

  let stopped = false;
  let status: LiveConnectionStatus | undefined;
  let connection: AbortController | undefined;
  /** Ends the current wait early: the page was shown, or the subscription stopped. */
  let wake: (() => void) | undefined;

  const setStatus = (next: LiveConnectionStatus) => {
    if (next === status) return;
    status = next;
    call(() => options.onStatus?.(next));
  };

  const onVisibilityChange = () => {
    if (isHidden()) connection?.abort();
    else wake?.();
  };
  doc?.addEventListener('visibilitychange', onVisibilityChange);

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = ms === Infinity ? undefined : setTimeout(() => done(), ms);
      const done = () => {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      };
      wake = done;
    });

  /**
   * Calls a callback of the caller's. One that throws is reported rather than let through, where
   * it would end the connection only for the next one to throw again.
   */
  const call = (callback: () => void) => {
    try {
      callback();
    } catch (error) {
      options.onError?.(error);
    }
  };

  /** One connection, until it ends. When the server got as far as listening, if it did. */
  const connect = async (): Promise<number | undefined> => {
    const controller = new AbortController();
    connection = controller;
    let readyAt: number | undefined;
    let lastEventAt = Date.now();
    const watchdog = setInterval(
      () => {
        if (Date.now() - lastEventAt > staleAfterMs) controller.abort();
      },
      Math.min(staleAfterMs / 3, 10_000),
    );
    try {
      const token = await getToken?.();
      if (controller.signal.aborted) return undefined;
      const stream = fetchEventSource(url, {
        signal: controller.signal,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        // Hiding is handled above, so that reopening goes through here for a fresh token.
        openWhenHidden: true,
        fetch: options.fetch,
        onopen: (response) => {
          const type = response.headers.get('content-type') ?? '';
          return !response.ok || !type.startsWith('text/event-stream')
            ? Promise.reject(new LiveStreamResponseError(response.status))
            : Promise.resolve();
        },
        onmessage: (message: EventSourceMessage) => {
          lastEventAt = Date.now();
          if (message.event === LIVE_READY_EVENT) {
            readyAt = Date.now();
            setStatus('live');
            call(() => options.onReady?.());
            return;
          }
          if (!channels.has(message.event)) return;
          const event = decodeLiveEvent(topics, message.event, message.data);
          if (event) call(() => options.onEvent(event));
        },
        onclose: () => {
          throw new StreamClosed();
        },
        // Thrown on, so fetchEventSource stops and the loop below retries.
        onerror: (error: unknown) => {
          throw error;
        },
      });
      // It settles once aborted, but its abort handler touches `document` and `window`; if that
      // throws, it never does, and this connection mustn't wait on it. Whatever it does after
      // that is of no interest.
      stream.catch(() => undefined);
      await Promise.race([stream, aborted(controller.signal)]);
    } catch (error) {
      if (!(error instanceof StreamClosed) && !controller.signal.aborted) {
        options.onError?.(error);
      }
    } finally {
      clearInterval(watchdog);
      if (connection === controller) connection = undefined;
    }
    return readyAt;
  };

  const run = async () => {
    let failures = 0;
    while (!stopped) {
      if (isHidden()) {
        setStatus('paused');
        await wait(Infinity);
        continue;
      }
      setStatus('connecting');
      // A stream that stayed up a while is reopened at once. One that never got going, or that the
      // server ended straight away (say, for a token about to expire), backs off.
      const readyAt = await connect();
      const healthy =
        readyAt !== undefined && Date.now() - readyAt >= minHealthyMs;
      failures = healthy ? 0 : failures + 1;
      if (stopped || failures === 0 || isHidden()) continue;
      const backoff = Math.min(maxRetryMs, retryMs * 2 ** (failures - 1));
      // Jittered, so clients a server dropped together don't all come back at once.
      await wait(backoff * (0.5 + Math.random() / 2));
    }
  };
  void run();

  return () => {
    stopped = true;
    doc?.removeEventListener('visibilitychange', onVisibilityChange);
    connection?.abort();
    wake?.();
  };
}

function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

function withTopics(url: string, topics: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}topics=${encodeURIComponent(topics)}`;
}
