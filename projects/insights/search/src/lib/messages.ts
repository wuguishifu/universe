import { and, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsAttachment,
  type InsightsSource,
  insightsSchema,
} from '@projects/insights-db-schema';
import { readableTexts } from '@projects/insights-discord-scraper/readable-text';

import { messageUrl } from './links';

const { conversations, messages } = insightsSchema;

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
