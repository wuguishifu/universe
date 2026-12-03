import { and, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsAttachment,
  type InsightsSource,
  insightsSchema,
} from '@platform/postgres-db';
import {
  collectMentionIds,
  normalizeContent,
} from '@projects/insights-discord-scraper/normalize';

import { messageUrl } from './links';

const { authors, conversations, messages } = insightsSchema;

export type InsightsMessage = {
  messageId: number;
  source: InsightsSource;
  sourceMessageId: string;
  containerId: string;
  conversationId: string;
  conversationName: string | null;
  parentConversationId: string | null;
  parentConversationName: string | null;
  authorId: string;
  authorName: string;
  authorIsBot: boolean;
  /** As the source sent it, with its markup (`<@123>`, `<:emoji:456>`). */
  content: string;
  /** The content for people to read: mentions as names, custom emoji as `:name:`. */
  text: string;
  replyToSourceMessageId: string | null;
  attachments: InsightsAttachment[];
  createdAt: Date;
  editedAt: Date | null;
  /** The message in its source's own app, if it has one. */
  url: string | null;
};

/** The messages with these IDs, in no particular order. IDs that don't exist are left out. */
export async function loadMessages(
  db: PostgresJsDatabase,
  messageIds: readonly number[],
): Promise<InsightsMessage[]> {
  if (messageIds.length === 0) return [];
  const parent = alias(conversations, 'parent_conversation');
  const rows = await db
    .select({
      messageId: messages.id,
      source: messages.source,
      sourceMessageId: messages.sourceMessageId,
      containerId: messages.containerId,
      conversationId: messages.conversationId,
      conversationName: conversations.name,
      parentConversationId: messages.parentConversationId,
      parentConversationName: parent.name,
      authorId: messages.authorId,
      authorName: messages.authorName,
      authorIsBot: messages.authorIsBot,
      content: messages.content,
      embedText: messages.embedText,
      replyToSourceMessageId: messages.replyToSourceMessageId,
      attachments: messages.attachments,
      createdAt: messages.createdAt,
      editedAt: messages.editedAt,
    })
    .from(messages)
    .leftJoin(
      conversations,
      and(
        eq(conversations.source, messages.source),
        eq(conversations.sourceConversationId, messages.conversationId),
      ),
    )
    .leftJoin(
      parent,
      and(
        eq(parent.source, messages.source),
        eq(parent.sourceConversationId, messages.parentConversationId),
      ),
    )
    .where(inArray(messages.id, [...messageIds]));

  const texts = await readableTexts(db, rows);
  return rows.map(({ embedText: _, ...row }, index) => ({
    ...row,
    text: texts[index] ?? row.content,
    url: messageUrl(row),
  }));
}

/**
 * Each message's content for people to read. embed_text already is that, with the names the bot
 * knew when it stored the message (roles included). Messages without one (bots, or too short to
 * embed) get their mentions named from what's stored: members and channels, but not roles.
 */
async function readableTexts(
  db: PostgresJsDatabase,
  rows: readonly {
    source: InsightsSource;
    containerId: string;
    content: string;
    embedText: string | null;
  }[],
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
