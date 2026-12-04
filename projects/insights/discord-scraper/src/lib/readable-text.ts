import { and, eq, inArray } from 'drizzle-orm';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsSource,
  insightsSchema,
} from '@projects/insights-db-schema';

import { collectMentionIds, normalizeContent } from './normalize';

const { authors, conversations } = insightsSchema;

/** What `readableTexts` needs of a stored message. */
export type ReadableSource = {
  source: InsightsSource;
  containerId: string;
  content: string;
  embedText: string | null;
};

/**
 * Each message's content for people (and window transcripts) to read, in the same order. embed_text
 * already is that, with the names the bot knew when it stored the message (roles included).
 * Messages without one (bots, or too short to embed) get their mentions named from what's stored:
 * members and channels, but not roles, whose names aren't kept.
 */
export async function readableTexts(
  db: PostgresJsDatabase,
  rows: readonly ReadableSource[],
): Promise<string[]> {
  const unnamed = rows.filter(
    (row) => row.embedText === null && row.source === 'discord',
  );
  const ids = collectMentionIds(unnamed.map((row) => row.content));
  const containerIds = [...new Set(unnamed.map((row) => row.containerId))];

  const [members, channels] = await Promise.all([
    ids.users.size
      ? db
          .select({
            containerId: authors.containerId,
            userId: authors.sourceUserId,
            username: authors.username,
            globalName: authors.globalName,
            nickname: authors.nickname,
          })
          .from(authors)
          .where(
            and(
              eq(authors.source, 'discord'),
              inArray(authors.containerId, containerIds),
              inArray(authors.sourceUserId, [...ids.users]),
            ),
          )
      : [],
    ids.channels.size
      ? db
          .select({
            id: conversations.sourceConversationId,
            name: conversations.name,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.source, 'discord'),
              inArray(conversations.sourceConversationId, [...ids.channels]),
            ),
          )
      : [],
  ]);

  const channelNames = new Map(
    channels.map((channel) => [channel.id, channel.name]),
  );
  // Nicknames are per server, so each server gets its own map of member names.
  const memberNames = new Map<string, Map<string, string>>();
  for (const member of members) {
    const names =
      memberNames.get(member.containerId) ?? new Map<string, string>();
    names.set(
      member.userId,
      member.nickname || member.globalName || member.username,
    );
    memberNames.set(member.containerId, names);
  }

  return rows.map((row) => {
    if (row.embedText !== null) return row.embedText;
    if (row.source !== 'discord') return row.content;
    return normalizeContent(row.content, {
      users: memberNames.get(row.containerId) ?? new Map<string, string>(),
      roles: new Map(),
      channels: channelNames,
    });
  });
}
