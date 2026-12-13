'use client';

import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import {
  formatSubscription,
  type LiveEvent,
  type LiveTopicMap,
} from '@libs/live-events-core';

import {
  type LiveConnectionStatus,
  subscribeLiveEvents,
  type SubscribeLiveEventsOptions,
} from './subscribe-live-events';

export type UseLiveEventsOptions<M extends LiveTopicMap> = Omit<
  SubscribeLiveEventsOptions<M>,
  'onStatus'
> & {
  /** False holds the stream closed, e.g. until there's a signed-in user. Default true. */
  enabled?: boolean;
};

/**
 * `subscribeLiveEvents` for a component, while it's mounted. It reconnects only when `url`, the
 * subscription or `enabled` changes: the callbacks and `getToken` can be new functions on every
 * render, and the latest ones are used.
 */
export function useLiveEvents<M extends LiveTopicMap>(
  options: UseLiveEventsOptions<M>,
): LiveConnectionStatus {
  const [status, setStatus] = useState<LiveConnectionStatus>('connecting');
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const { url, enabled = true } = options;
  const subscriptionKey = formatSubscription(options.subscription);
  useEffect(() => {
    if (!enabled) return;
    const current = latest.current;
    return subscribeLiveEvents<M>({
      ...current,
      url,
      // Always bridged, so a getToken that only arrives on a later render is still used.
      getToken: () => latest.current.getToken?.(),
      onEvent: (event) => latest.current.onEvent(event),
      onReady: () => latest.current.onReady?.(),
      onError: (error) => latest.current.onError?.(error),
      onStatus: setStatus,
    });
    // Keyed by the subscription's string, not the array, which is new on every render.
  }, [url, subscriptionKey, enabled]);

  return enabled ? status : 'connecting';
}

export type UseLiveQueryInvalidationOptions<M extends LiveTopicMap> = Omit<
  UseLiveEventsOptions<M>,
  'onEvent' | 'onReady'
> & {
  /** The queries this subscription keeps fresh: all invalidated each time the stream is ready. */
  queryKeys: readonly QueryKey[];
  /** The queries one event makes stale. Default: all of `queryKeys`. */
  queryKeysFor?: (event: LiveEvent<M>) => readonly QueryKey[];
};

/**
 * Keeps TanStack queries fresh from live events: an event invalidates the queries it covers, and
 * every (re)connect invalidates all of them, since events sent while the stream was down are gone.
 */
export function useLiveQueryInvalidation<M extends LiveTopicMap>({
  queryKeys,
  queryKeysFor,
  ...options
}: UseLiveQueryInvalidationOptions<M>): LiveConnectionStatus {
  const queryClient = useQueryClient();
  const invalidate = (keys: readonly QueryKey[]) => {
    for (const queryKey of keys) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
  return useLiveEvents<M>({
    ...options,
    onEvent: (event) => invalidate(queryKeysFor?.(event) ?? queryKeys),
    onReady: () => invalidate(queryKeys),
  });
}
