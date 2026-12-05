// Pure, with no workspace imports, so `node --test` can load it on Node's type stripping.

/**
 * Orders Discord IDs (snowflakes) by when they were made. They're 64-bit integers sent as strings,
 * so neither string nor Number comparison is safe.
 */
export function compareSnowflakes(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function newestSnowflake(ids: Iterable<string>): string | undefined {
  let newest: string | undefined;
  for (const id of ids) {
    if (newest === undefined || compareSnowflakes(id, newest) > 0) newest = id;
  }
  return newest;
}

export function oldestSnowflake(ids: Iterable<string>): string | undefined {
  let oldest: string | undefined;
  for (const id of ids) {
    if (oldest === undefined || compareSnowflakes(id, oldest) < 0) oldest = id;
  }
  return oldest;
}

/** The most messages Discord returns per page. */
export const MESSAGES_PAGE_SIZE = 100;

/**
 * Where the next page starts when paging through a channel's history, or null when this page was
 * the last. Discord returns at most MESSAGES_PAGE_SIZE messages, newest first, either way.
 */
export function nextPageCursor(
  direction: 'backward' | 'forward',
  pageIds: readonly string[],
  pageSize = MESSAGES_PAGE_SIZE,
): string | null {
  if (pageIds.length < pageSize) return null;
  const cursor =
    direction === 'backward'
      ? oldestSnowflake(pageIds)
      : newestSnowflake(pageIds);
  return cursor ?? null;
}

/** Discord's epoch: snowflakes count milliseconds from the start of 2015. */
const DISCORD_EPOCH_MS = 1_420_070_400_000n;

/** When a snowflake was made. */
export function snowflakeDate(id: string): Date {
  return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH_MS));
}
