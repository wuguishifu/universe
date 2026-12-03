import { and, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { insightsSchema } from '@projects/insights-db-schema';

import { type InsightsMessage, loadMessages } from './messages';
import { toVectorLiteral } from './vectors';

export { toVectorLiteral } from './vectors';

const { messages, messageEmbeddings } = insightsSchema;

/**
 * The instruction every search query is embedded with (`EmbeddingsClient.embedQuery`). Messages
 * are embedded without one. Changing it changes every query's vector, so keep it fixed.
 */
export const INSIGHTS_QUERY_INSTRUCTION =
  'Given a search query, retrieve chat messages relevant to it';

export const DEFAULT_SEARCH_LIMIT = 20;

export type SearchOptions = {
  /** The query's vector, from `embedQuery` with INSIGHTS_QUERY_INSTRUCTION. */
  vector: readonly number[];
  /** The model that made `vector`: only that model's message vectors are compared with it. */
  model: string;
  limit?: number;
  /** Only messages in these channels or forums (threads included). */
  channelIds?: string[];
  /**
   * How many messages before and after each hit to include, from the same channel or thread.
   * Default none.
   */
  context?: number;
};

export type SearchHit = InsightsMessage & {
  /** Cosine similarity with the query, from -1 to 1 (higher is closer). */
  similarity: number;
  /** Up to `context` messages sent just before the hit, oldest first. */
  before: InsightsMessage[];
  /** Up to `context` messages sent just after the hit, oldest first. */
  after: InsightsMessage[];
};

/** The messages closest in meaning to a query, closest first. */
export async function searchMessages(
  db: PostgresJsDatabase,
  {
    vector,
    model,
    limit = DEFAULT_SEARCH_LIMIT,
    channelIds,
    context = 0,
  }: SearchOptions,
): Promise<SearchHit[]> {
  const distance = sql<number>`${messageEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;

  const ranked = await db
    .select({ messageId: messages.id, distance: distance.mapWith(Number) })
    .from(messageEmbeddings)
    .innerJoin(messages, eq(messages.id, messageEmbeddings.messageId))
    .where(
      and(
        eq(messageEmbeddings.model, model),
        // A vector of the text before an edit would rank the message by words it no longer has;
        // the message is searchable again once its new text is embedded.
        eq(messageEmbeddings.inputHash, messages.embedTextHash),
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
    .limit(limit);
  if (ranked.length === 0) return [];

  const hitIds = ranked.map(({ messageId }) => messageId);
  const neighbors =
    context > 0 ? await surroundingIds(db, hitIds, context) : [];
  const loaded = new Map(
    (
      await loadMessages(db, [
        ...hitIds,
        ...neighbors.map(({ messageId }) => messageId),
      ])
    ).map((message) => [message.messageId, message]),
  );

  const hits: SearchHit[] = [];
  for (const { messageId, distance } of ranked) {
    const message = loaded.get(messageId);
    // Deleted between the two queries.
    if (!message) continue;
    const around = (side: 'before' | 'after') =>
      neighbors
        .filter((row) => row.hitId === messageId && row.side === side)
        .map((row) => loaded.get(row.messageId))
        .filter((row) => row !== undefined)
        .sort(byCreatedAt);
    hits.push({
      ...message,
      similarity: 1 - distance,
      before: around('before'),
      after: around('after'),
    });
  }
  return hits;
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
