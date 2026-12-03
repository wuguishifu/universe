import { and, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { insightsSchema } from '@projects/insights-db-schema';

import {
  comparePositions,
  fuse,
  sliceAround,
  type MessageMatch,
  mergeSpans,
  type Position,
  type Span,
  type WindowMatch,
} from './fusion';
import { type InsightsMessage, loadMessages } from './messages';
import { toVectorLiteral } from './vectors';

export { toVectorLiteral } from './vectors';

const { messages, messageEmbeddings, windows, windowEmbeddings } =
  insightsSchema;

/**
 * Extra nearest neighbours fetched beyond the limit, to make up for stale vectors (of text since
 * edited or redone, until the sweep re-embeds it), which are dropped after the query.
 */
const STALE_SLACK = 10;
/**
 * Most nearest neighbours fetched while looking past stale vectors, as after a normalizer or
 * windower version bump, before the sweep has re-embedded the changed text.
 */
const MAX_CANDIDATES = 2000;
/**
 * Most messages a window result shows. A window has at most 10 people's messages, but bots' in
 * between and merged overlapping windows can make the stretch much longer.
 */
const MAX_WINDOW_MESSAGES = 20;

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
function nearestNeighbours<T>(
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
 * The instruction every message query is embedded with (`EmbeddingsClient.embedQuery`). Messages
 * are embedded without one. Changing it changes every query's vector, so keep it fixed.
 */
export const INSIGHTS_QUERY_INSTRUCTION =
  'Given a search query, retrieve chat messages relevant to it';

/** As INSIGHTS_QUERY_INSTRUCTION, for the query compared with windows of conversation. */
export const INSIGHTS_WINDOW_QUERY_INSTRUCTION =
  'Given a search query, retrieve excerpts of chat conversations relevant to it';

export const DEFAULT_SEARCH_LIMIT = 20;

/**
 * - `messages`: single messages closest to the query.
 * - `windows`: stretches of conversation (insights.windows) closest to the query.
 * - `fused`: both, merged by rank: exact one-line matches and whole exchanges.
 */
export const SEARCH_MODES = ['fused', 'windows', 'messages'] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export type SearchOptions = {
  /** Default `fused`. */
  mode?: SearchMode;
  /**
   * The query's vector, from `embedQuery` with INSIGHTS_QUERY_INSTRUCTION. Every mode needs it:
   * `windows` uses it to pick each window's closest message.
   */
  vector: readonly number[];
  /**
   * The query's vector from `embedQuery` with INSIGHTS_WINDOW_QUERY_INSTRUCTION. Needed by
   * `windows` and `fused` (see `needsWindowVector`).
   */
  windowVector?: readonly number[];
  /** The model that made the vectors: only that model's stored vectors are compared with them. */
  model: string;
  limit?: number;
  /** Only messages in these channels or forums (threads included). */
  channelIds?: string[];
  /**
   * How many messages before and after each message match to include, from the same channel or
   * thread. Default none. A window match shows its window instead.
   */
  context?: number;
};

export type SearchHit = InsightsMessage & {
  /**
   * Cosine similarity with the query, from -1 to 1 (higher is closer): the message's, or for a
   * match only by window, the window's.
   */
  similarity: number;
  /**
   * What found it: the message itself, a window it's in (the hit is then the window's closest
   * message, and `before`/`after` the rest of the window), or both.
   */
  matchedBy: 'message' | 'window' | 'both';
  /** Messages sent just before the hit, oldest first. */
  before: InsightsMessage[];
  /** Messages sent just after the hit, oldest first. */
  after: InsightsMessage[];
};

/** Whether `mode` needs the query embedded with INSIGHTS_WINDOW_QUERY_INSTRUCTION too. */
export function needsWindowVector(mode: SearchMode): boolean {
  return mode !== 'messages';
}

/**
 * The messages, and stretches of conversation, closest in meaning to a query, best first. With
 * `fused`, each list's top 2 × `limit` are merged by reciprocal rank fusion (see `fusion.ts`).
 */
export async function searchMessages(
  db: PostgresJsDatabase,
  {
    mode = 'fused',
    vector,
    windowVector,
    model,
    limit = DEFAULT_SEARCH_LIMIT,
    channelIds,
    context = 0,
  }: SearchOptions,
): Promise<SearchHit[]> {
  if (needsWindowVector(mode) && !windowVector) {
    throw new Error(`Searching ${mode} needs windowVector`);
  }
  // Fusing needs room to agree; merging overlapping windows also shrinks the window list.
  const candidates = mode === 'messages' ? limit : limit * 2;
  const [messageMatches, windowMatches] = await Promise.all([
    mode === 'windows'
      ? []
      : closestMessages(db, { vector, model, channelIds, limit: candidates }),
    windowVector && mode !== 'messages'
      ? closestWindows(db, {
          vector: windowVector,
          model,
          channelIds,
          limit: candidates,
        })
      : [],
  ]);
  const fused = fuse(messageMatches, mergeSpans(windowMatches), limit);
  if (fused.length === 0) return [];

  const spans = fused.flatMap((result) =>
    result.kind === 'span' ? [result.span] : [],
  );
  const members = await spanMembers(db, spans);
  const closest = await closestMembers(db, {
    vector,
    model,
    messageIds: [...members.values()].flat().map((member) => member.id),
  });

  type Planned = {
    hitId: number;
    similarity: number;
    matchedBy: SearchHit['matchedBy'];
    /** The window's messages, for a window match. */
    window?: number[];
  };
  const planned: Planned[] = fused.map((result) => {
    if (result.kind === 'message') {
      return {
        hitId: result.message.messageId,
        similarity: 1 - result.message.distance,
        matchedBy: 'message',
      };
    }
    const ids = (members.get(result.span) ?? []).map((member) => member.id);
    const best = ids.reduce<{ id: number; distance: number } | undefined>(
      (found, id) => {
        const distance = closest.get(id);
        return distance !== undefined && (!found || distance < found.distance)
          ? { id, distance }
          : found;
      },
      undefined,
    );
    const hitId = best?.id ?? ids[0] ?? result.span.first.id;
    return {
      hitId,
      similarity: result.message
        ? 1 - (closest.get(hitId) ?? result.message.distance)
        : 1 - result.span.distance,
      matchedBy: result.message ? 'both' : 'window',
      window: sliceAround(
        ids,
        Math.max(0, ids.indexOf(hitId)),
        MAX_WINDOW_MESSAGES,
      ),
    };
  });

  const alone = planned
    .filter((plan) => !plan.window)
    .map((plan) => plan.hitId);
  const neighbors =
    context > 0 && alone.length > 0
      ? await surroundingIds(db, alone, context)
      : [];
  const loaded = new Map(
    (
      await loadMessages(db, [
        ...planned.flatMap((plan) => [plan.hitId, ...(plan.window ?? [])]),
        ...neighbors.map(({ messageId }) => messageId),
      ])
    ).map((message) => [message.messageId, message]),
  );

  const hits: SearchHit[] = [];
  for (const plan of planned) {
    const message = loaded.get(plan.hitId);
    // Deleted between the queries.
    if (!message) continue;
    const around = plan.window
      ? plan.window
          .map((id) => loaded.get(id))
          .filter((row) => row !== undefined)
      : neighbors
          .filter((row) => row.hitId === plan.hitId)
          .map((row) => loaded.get(row.messageId))
          .filter((row) => row !== undefined);
    around.sort(byCreatedAt);
    hits.push({
      ...message,
      similarity: plan.similarity,
      matchedBy: plan.matchedBy,
      before: around.filter((row) => byCreatedAt(row, message) < 0),
      after: around.filter((row) => byCreatedAt(row, message) > 0),
    });
  }
  return hits;
}

/** The message query's closest messages, ranked from 1. */
async function closestMessages(
  db: PostgresJsDatabase,
  {
    vector,
    model,
    channelIds,
    limit,
  }: {
    vector: readonly number[];
    model: string;
    channelIds: string[] | undefined;
    limit: number;
  },
): Promise<MessageMatch[]> {
  const distance = sql<number>`${messageEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;
  const rows = await freshNearest(limit, (count) =>
    nearestNeighbours(db, (tx) =>
      tx
        .select({
          messageId: messages.id,
          conversationId: messages.conversationId,
          createdAt: messages.createdAt,
          distance: distance.mapWith(Number),
          // Checked here rather than in WHERE (see freshNearest): Postgres can't tell the two hashes
          // nearly always match, guesses the condition drops almost every row, and scans every
          // vector instead of walking the HNSW index.
          fresh: sql<boolean>`${messageEmbeddings.inputHash} = ${messages.embedTextHash}`,
        })
        .from(messageEmbeddings)
        .innerJoin(messages, eq(messages.id, messageEmbeddings.messageId))
        .where(
          and(
            eq(messageEmbeddings.model, model),
            channelIds?.length
              ? or(
                  inArray(messages.conversationId, channelIds),
                  inArray(messages.parentConversationId, channelIds),
                )
              : undefined,
          ),
        )
        // Ordering by the distance expression itself lets Postgres use the HNSW index.
        .orderBy(distance)
        .limit(count),
    ),
  );
  return rows.map((row, index) => ({
    messageId: row.messageId,
    conversationId: row.conversationId,
    position: { createdAt: row.createdAt, id: row.messageId },
    distance: row.distance,
    rank: index + 1,
  }));
}

/** The window query's closest windows, closest first. */
async function closestWindows(
  db: PostgresJsDatabase,
  {
    vector,
    model,
    channelIds,
    limit,
  }: {
    vector: readonly number[];
    model: string;
    channelIds: string[] | undefined;
    limit: number;
  },
): Promise<WindowMatch[]> {
  const distance = sql<number>`${windowEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;
  const rows = await freshNearest(limit, (count) =>
    nearestNeighbours(db, (tx) =>
      tx
        .select({
          conversationId: windows.conversationId,
          firstMessageId: windows.firstMessageId,
          firstCreatedAt: windows.firstCreatedAt,
          lastMessageId: windows.lastMessageId,
          lastCreatedAt: windows.lastCreatedAt,
          distance: distance.mapWith(Number),
          // Not in WHERE, for the same reason as in closestMessages.
          fresh: sql<boolean>`${windowEmbeddings.inputHash} = ${windows.embedTextHash}`,
        })
        .from(windowEmbeddings)
        .innerJoin(windows, eq(windows.id, windowEmbeddings.windowId))
        .where(
          and(
            eq(windowEmbeddings.model, model),
            channelIds?.length
              ? or(
                  inArray(windows.conversationId, channelIds),
                  inArray(windows.parentConversationId, channelIds),
                )
              : undefined,
          ),
        )
        .orderBy(distance)
        .limit(count),
    ),
  );
  return rows.map((row) => ({
    conversationId: row.conversationId,
    first: { createdAt: row.firstCreatedAt, id: row.firstMessageId },
    last: { createdAt: row.lastCreatedAt, id: row.lastMessageId },
    distance: row.distance,
  }));
}

/**
 * The `limit` closest rows whose vector is of their current text, closest first. Stale vectors
 * (their text edited or redone, until the sweep re-embeds it) are dropped: they'd rank a row by
 * words it no longer has. When stale rows crowd out fresh ones, `fetch` is asked for more, up to
 * MAX_CANDIDATES, until enough are fresh or there are no more rows.
 */
async function freshNearest<T extends { fresh: boolean; distance: number }>(
  limit: number,
  fetch: (count: number) => Promise<T[]>,
): Promise<T[]> {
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

/**
 * Each span's messages, oldest first: every message of its conversation from its first to its
 * last, bots' included (windows leave those out of what they embed, not out of the conversation).
 */
async function spanMembers(
  db: PostgresJsDatabase,
  spans: readonly Span[],
): Promise<Map<Span, Position[]>> {
  if (spans.length === 0) return new Map();
  const rows = await db
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      or(
        ...spans.map((span) =>
          and(
            eq(messages.conversationId, span.conversationId),
            sql`(${messages.createdAt}, ${messages.id}) >= (${span.first.createdAt.toISOString()}::timestamptz, ${span.first.id})`,
            sql`(${messages.createdAt}, ${messages.id}) <= (${span.last.createdAt.toISOString()}::timestamptz, ${span.last.id})`,
          ),
        ),
      ),
    );
  return new Map(
    spans.map((span) => [
      span,
      rows
        .filter(
          (row) =>
            row.conversationId === span.conversationId &&
            comparePositions(row, span.first) >= 0 &&
            comparePositions(row, span.last) <= 0,
        )
        .sort(comparePositions),
    ]),
  );
}

/** Each of these messages' distance from the message query, for those with a current vector. */
async function closestMembers(
  db: PostgresJsDatabase,
  {
    vector,
    model,
    messageIds,
  }: { vector: readonly number[]; model: string; messageIds: number[] },
): Promise<Map<number, number>> {
  if (messageIds.length === 0) return new Map();
  const distance = sql<number>`${messageEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;
  const rows = await db
    .select({
      messageId: messageEmbeddings.messageId,
      distance: distance.mapWith(Number),
    })
    .from(messageEmbeddings)
    .innerJoin(messages, eq(messages.id, messageEmbeddings.messageId))
    .where(
      and(
        inArray(messageEmbeddings.messageId, messageIds),
        eq(messageEmbeddings.model, model),
        eq(messageEmbeddings.inputHash, messages.embedTextHash),
      ),
    );
  return new Map(rows.map((row) => [row.messageId, row.distance]));
}

type Neighbor = {
  hitId: number;
  messageId: number;
  side: 'before' | 'after';
};

/**
 * The IDs of up to `count` messages on each side of each hit, in the same channel or thread: one
 * query per side, each a lateral join.
 */
async function surroundingIds(
  db: PostgresJsDatabase,
  hitIds: number[],
  count: number,
): Promise<Neighbor[]> {
  const side = async (which: 'before' | 'after'): Promise<Neighbor[]> => {
    const hit = alias(messages, 'hit');
    const near = alias(messages, 'near');
    const isBefore = which === 'before';
    // Ordered exactly as messages_conversation_created_at_idx is (DESC NULLS LAST, or backwards
    // through it), so Postgres walks the index from the hit and stops after `count` rows instead
    // of sorting the conversation. The row comparison keeps messages sent in the same millisecond
    // as the hit (but not the hit itself); with only created_at in the ORDER BY their order among
    // themselves is arbitrary, which is fine for context.
    const neighbors = db
      .select({ messageId: near.id })
      .from(near)
      .where(
        and(
          eq(near.source, hit.source),
          eq(near.conversationId, hit.conversationId),
          isBefore
            ? lte(near.createdAt, hit.createdAt)
            : gte(near.createdAt, hit.createdAt),
          isBefore
            ? sql`(${near.createdAt}, ${near.id}) < (${hit.createdAt}, ${hit.id})`
            : sql`(${near.createdAt}, ${near.id}) > (${hit.createdAt}, ${hit.id})`,
        ),
      )
      .orderBy(
        isBefore
          ? sql`${near.createdAt} desc nulls last`
          : sql`${near.createdAt} asc nulls first`,
      )
      .limit(count)
      .as('neighbors');
    const rows = await db
      .select({ hitId: hit.id, messageId: neighbors.messageId })
      .from(hit)
      .innerJoinLateral(neighbors, sql`true`)
      .where(inArray(hit.id, hitIds));
    return rows.map((row) => ({ ...row, side: which }));
  };
  const [before, after] = await Promise.all([side('before'), side('after')]);
  return [...before, ...after];
}

function byCreatedAt(a: InsightsMessage, b: InsightsMessage): number {
  return (
    a.createdAt.getTime() - b.createdAt.getTime() || a.messageId - b.messageId
  );
}
