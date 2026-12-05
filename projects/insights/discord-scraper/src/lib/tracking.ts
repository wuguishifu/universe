/** Sends an analytics event; the app passes its TrackingService's `trackEvent`. */
export type TrackEvent = (event: {
  name: string;
  properties?: Record<string, string | number | boolean | null>;
  extra?: Record<string, unknown>;
}) => void;

/** What the scraper logs through; a Nest `Logger` fits. */
export type ScraperLogger = {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
};

/** Runs `fn` over `items`, at most `concurrency` at a time. */
export async function forEachConcurrently<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  // One iterator shared by every worker, so each item is taken once.
  const remaining = items.values();
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      for (const item of remaining) await fn(item);
    },
  );
  await Promise.all(workers);
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // Some errors (e.g. fetch's "fetch failed") hide the real reason in `cause`.
  return error.cause instanceof Error
    ? `${error.message}: ${error.cause.message}`
    : error.message;
}
