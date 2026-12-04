import { sql } from 'drizzle-orm';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

/**
 * Extra nearest neighbours fetched beyond the limit, to make up for stale vectors (of text or an
 * image since changed, until the sweep re-embeds it), which are dropped after the query.
 */
const STALE_SLACK = 10;
/**
 * Most nearest neighbours fetched while looking past stale vectors, as after a normalizer or
 * windower version bump, before the sweep has re-embedded the changed text.
 */
const MAX_CANDIDATES = 2000;

type Transaction = Parameters<
  Parameters<PostgresJsDatabase['transaction']>[0]
>[0];

/**
 * HNSW candidates kept while searching (pgvector's default is 40). On this data, raising it to 100
 * found about 2% more of the exact top 40 for about 10ms a query.
 */
const HNSW_EF_SEARCH = 100;

/**
 * Runs a nearest-neighbour query with the settings it needs to use its HNSW index correctly, for
 * this transaction only:
 * - Iterative index scans: without them an HNSW scan stops after `hnsw.ef_search` candidates and
 *   filters afterwards, so a channel filter, or a limit above ef_search, silently returns fewer
 *   rows. `relaxed_order` can return rows slightly out of order, so callers sort by distance again.
 * - Custom plans: the driver prepares statements, and a generic plan (which Postgres may switch to
 *   after a few runs) can't see the vector or the limit, so it scans every vector instead.
 */
export function nearestNeighbours<T>(
  db: PostgresJsDatabase,
  query: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
    await tx.execute(sql.raw(`set local hnsw.ef_search = ${HNSW_EF_SEARCH}`));
    await tx.execute(sql`set local plan_cache_mode = force_custom_plan`);
    return query(tx);
  });
}

/**
 * The `limit` closest rows whose vector is of their current input, closest first. Stale vectors
 * (their input changed, until the sweep re-embeds it) are dropped: they'd rank a row by
 * words it no longer has. When stale rows crowd out fresh ones, `fetch` is asked for more, up to
 * MAX_CANDIDATES, until enough are fresh or there are no more rows.
 */
export async function freshNearest<
  T extends { fresh: boolean; distance: number },
>(limit: number, fetch: (count: number) => Promise<T[]>): Promise<T[]> {
  for (
    let count = limit + STALE_SLACK;
    ;
    count = Math.min(count * 4, MAX_CANDIDATES)
  ) {
    const rows = await fetch(count);
    const fresh = rows.filter((row) => row.fresh);
    if (
      fresh.length >= limit ||
      rows.length < count ||
      count >= MAX_CANDIDATES
    ) {
      // Iterative scans in relaxed order can return rows slightly out of order.
      return fresh.sort((a, b) => a.distance - b.distance).slice(0, limit);
    }
  }
}
