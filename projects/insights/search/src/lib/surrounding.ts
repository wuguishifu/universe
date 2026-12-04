import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { insightsSchema } from '@projects/insights-db-schema';

import { type InsightsMessage } from './messages';

const { messages } = insightsSchema;

export type Neighbor = {
  hitId: number;
  messageId: number;
  side: 'before' | 'after';
};

/**
 * The IDs of up to `count` messages on each side of each hit, in the same channel or thread: one
 * query per side, each a lateral join.
 */
export async function surroundingIds(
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

/** Oldest first. */
export function byCreatedAt(a: InsightsMessage, b: InsightsMessage): number {
  return (
    a.createdAt.getTime() - b.createdAt.getTime() || a.messageId - b.messageId
  );
}
