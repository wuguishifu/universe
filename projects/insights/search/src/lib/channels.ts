import { and, asc, eq, inArray } from 'drizzle-orm';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsSource,
  insightsSchema,
} from '@projects/insights-db-schema';

const { conversations } = insightsSchema;

export type IndexedChannel = {
  source: InsightsSource;
  id: string;
  name: string;
  kind: 'channel' | 'forum';
};

/**
 * The channels and forums being indexed, by name: what `searchMessages`' `channelIds` can narrow
 * to. Their threads are indexed with them, so they aren't listed.
 */
export async function listIndexedChannels(
  db: PostgresJsDatabase,
): Promise<IndexedChannel[]> {
  const rows = await db
    .select({
      source: conversations.source,
      id: conversations.sourceConversationId,
      name: conversations.name,
      kind: conversations.kind,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.enabled, true),
        inArray(conversations.kind, ['channel', 'forum']),
      ),
    )
    .orderBy(asc(conversations.name));
  return rows.flatMap(({ kind, ...row }) =>
    kind === 'thread' ? [] : [{ ...row, kind }],
  );
}
