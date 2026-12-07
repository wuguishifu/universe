/** Matches SIGNING_WINDOW_MS in convex/common/signing.ts. */
export const SIGNING_WINDOW_MS = 6 * 60 * 60 * 1000;

/** The `signingWindow` argument Convex's media queries take, for `now`. */
export function currentSigningWindow(now: number): number {
  return Math.floor(now / SIGNING_WINDOW_MS);
}

/**
 * How long until the next window, in whole seconds. A URL signed in a window stays valid for a
 * whole window after it, so a response holding one can be cached this long.
 */
export function secondsLeftInWindow(now: number): number {
  const next = (currentSigningWindow(now) + 1) * SIGNING_WINDOW_MS;
  return Math.max(1, Math.floor((next - now) / 1000));
}
