'use client';

import { useEffect, useState } from 'react';

import { currentSigningWindow, SIGNING_WINDOW_MS } from './window';

/**
 * The `signingWindow` argument for Convex's media queries, moving on when the next window starts.
 * Convex refuses windows more than one away from its own, and the queries rerun whenever their
 * data changes, so a page left open would start failing if this stood still.
 */
export function useSigningWindow(): number {
  const [window, setWindow] = useState(() => currentSigningWindow(Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // Reschedules every time, even when the window hasn't moved (the clock stepped back), since
    // an unchanged window wouldn't rerun an effect keyed on it.
    const schedule = () => {
      // A second late, so the clock is past the boundary when it's read.
      const untilNext =
        (currentSigningWindow(Date.now()) + 1) * SIGNING_WINDOW_MS -
        Date.now() +
        1000;
      timer = setTimeout(() => {
        setWindow(currentSigningWindow(Date.now()));
        schedule();
      }, untilNext);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);
  return window;
}
