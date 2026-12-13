'use client';

import { useEffect, useState } from 'react';

/** Matches SIGNING_WINDOW_MS in @libs/photos-library-core's media-signer.service.ts. */
const SIGNING_WINDOW_MS = 6 * 60 * 60 * 1000;

const currentWindow = () => Math.floor(Date.now() / SIGNING_WINDOW_MS);

/**
 * The window the service signs media URLs for, moving on when the next window starts. The
 * album's queries are keyed by it, so a page left open refetches its URLs before they expire (they
 * last two windows).
 */
export function useSigningWindow(): number {
  const [window, setWindow] = useState(currentWindow);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // Reschedules every time, even when the window hasn't moved (the clock stepped back), since
    // an unchanged window wouldn't rerun an effect keyed on it.
    const schedule = () => {
      // A second late, so the client's clock is past the boundary when it reads it.
      const untilNext =
        (currentWindow() + 1) * SIGNING_WINDOW_MS - Date.now() + 1000;
      timer = setTimeout(() => {
        setWindow(currentWindow());
        schedule();
      }, untilNext);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);
  return window;
}
