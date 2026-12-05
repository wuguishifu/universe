import { useEffect, useState } from 'react';

/**
 * The current time, updated every `intervalMs`, for relative times that stay right. It starts at
 * `renderedAt`, the time the server component rendered, so the server's HTML and the client's first
 * render agree (two `Date.now()` calls could land either side of a rounding boundary and fail
 * hydration); it switches to the browser's clock once mounted.
 */
export function useNow(renderedAt: number, intervalMs = 60_000): number {
  const [now, setNow] = useState(renderedAt);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
