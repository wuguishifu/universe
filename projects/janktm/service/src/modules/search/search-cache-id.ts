import { createHash } from 'node:crypto';

/**
 * The cache id for a search: a hash of everything that shapes its results, so the same link gives
 * the same id, and the query itself never appears in a Redis key.
 */
export function searchCacheId(params: {
  query: string;
  limit: number;
  context: number;
  channelId?: string;
  mode?: string;
}): string {
  const parts = [
    params.query,
    params.mode ?? null,
    params.limit,
    params.context,
    params.channelId ?? null,
  ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
