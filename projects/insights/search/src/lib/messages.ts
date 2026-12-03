import { and, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsAttachment,
  type InsightsSource,
  insightsSchema,
} from '@projects/insights-db-schema';
import { readableTexts } from '@projects/insights-discord-scraper/readable-text';
import {
  cutText,
  REPLY_QUOTE_MAX_CHARACTERS,
  renderBody,
} from '@projects/insights-discord-scraper/windows';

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
  /**
   * What it replies to, quoted: its author and the start of its text (attachments as `[image]` or
   * `[file: name]`). Null when it isn't a reply or the replied-to message isn't stored.
   */
  replyTo: ReplyQuote | null;
  attachments: InsightsAttachment[];
  createdAt: Date;
  editedAt: Date | null;
  /** The message in its source's own app, if it has one. */
  url: string | null;
};

export type ReplyQuote = {
  sourceMessageId: string;
  authorName: string;
  text: string;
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

  const [texts, quotes] = await Promise.all([
    readableTexts(db, rows),
    replyQuotes(
      db,
      rows.flatMap((row) =>
        row.replyToSourceMessageId
          ? [
              {
                source: row.source,
                sourceMessageId: row.replyToSourceMessageId,
              },
            ]
          : [],
      ),
    ),
  ]);
  return rows.map(({ embedText: _, ...row }, index) => ({
    ...row,
    text: texts[index] ?? row.content,
    replyTo: row.replyToSourceMessageId
      ? (quotes.get(replyKey(row.source, row.replyToSourceMessageId)) ?? null)
      : null,
    url: messageUrl(row),
  }));
}

/** Message IDs are only unique within their source. */
function replyKey(source: InsightsSource, sourceMessageId: string): string {
  return `${source}:${sourceMessageId}`;
}

/** Quotes of the replied-to messages that are stored, by `replyKey`. */
async function replyQuotes(
  db: PostgresJsDatabase,
  references: readonly { source: InsightsSource; sourceMessageId: string }[],
): Promise<Map<string, ReplyQuote>> {
  const bySource = new Map<InsightsSource, Set<string>>();
  for (const { source, sourceMessageId } of references) {
    const ids = bySource.get(source) ?? new Set<string>();
    ids.add(sourceMessageId);
    bySource.set(source, ids);
  }
  if (bySource.size === 0) return new Map();
  const rows = await db
    .select({
      source: messages.source,
      sourceMessageId: messages.sourceMessageId,
      containerId: messages.containerId,
      authorName: messages.authorName,
      content: messages.content,
      embedText: messages.embedText,
      attachments: messages.attachments,
    })
    .from(messages)
    .where(
      or(
        ...[...bySource].map(([source, ids]) =>
          and(
            eq(messages.source, source),
            inArray(messages.sourceMessageId, [...ids]),
          ),
        ),
      ),
    );
  const texts = await readableTexts(db, rows);
  return new Map(
    rows.map((row, index) => [
      replyKey(row.source, row.sourceMessageId),
      {
        sourceMessageId: row.sourceMessageId,
        authorName: row.authorName,
        text: cutText(
          renderBody({
            text: texts[index] ?? row.content,
            attachments: row.attachments,
          }).replace(/\s+/g, ' '),
          REPLY_QUOTE_MAX_CHARACTERS,
        ),
      },
    ]),
  );
}
