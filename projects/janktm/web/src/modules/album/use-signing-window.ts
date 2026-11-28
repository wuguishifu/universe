'use client';

import { useEffect, useState } from 'react';

/** Matches SIGNING_WINDOW_MS in convex/album/signing.ts. */
const SIGNING_WINDOW_MS = 6 * 60 * 60 * 1000;

const currentWindow = () => Math.floor(Date.now() / SIGNING_WINDOW_MS);

/**
 * The `signingWindow` argument for the album's queries, moving on when the next window starts.
 * Convex refuses windows more than one away from its own, and the album's queries rerun whenever
 * its items change, so a page left open would start failing if this stood still.
 */
export function useSigningWindow(): number {
  const [window, setWindow] = useState(currentWindow);
  useEffect(() => {
    // A second late, so the client's clock is past the boundary when it reads it.
    const untilNext = (window + 1) * SIGNING_WINDOW_MS - Date.now() + 1000;
    const timer = setTimeout(
      () => setWindow(currentWindow()),
      Math.max(untilNext, 0),
    );
    return () => clearTimeout(timer);
  }, [window]);
  return window;
}
