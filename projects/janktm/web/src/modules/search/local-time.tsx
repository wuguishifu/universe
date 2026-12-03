'use client';

import { useSyncExternalStore } from 'react';

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dayAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
const full = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'full',
  timeStyle: 'long',
});

const subscribe = () => () => undefined;

/**
 * A time in the viewer's own time zone. The server doesn't know it, so the page is rendered with
 * a blank here and the browser fills it in.
 */
export function LocalTime({
  at,
  withDate = false,
  className,
}: {
  at: number;
  withDate?: boolean;
  className?: string;
}) {
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={inBrowser ? full.format(at) : undefined}
      className={className}
    >
      {inBrowser ? (withDate ? dayAndTime : time).format(at) : ' '}
    </time>
  );
}
