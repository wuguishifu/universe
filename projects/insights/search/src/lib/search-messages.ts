import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { type InsightsAttachment, insightsSchema } from '@platform/postgres-db';

import { toVectorLiteral } from './vectors';

export { toVectorLiteral } from './vectors';

const { conversations, messages, messageEmbeddings } = insightsSchema;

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
};

export type SearchHit = {
  messageId: number;
  source: string;
  sourceMessageId: string;
  containerId: string;
  conversationId: string;
  conversationName: string | null;
  parentConversationId: string | null;
  parentConversationName: string | null;
  authorId: string;
  authorName: string;
  content: string;
  replyToSourceMessageId: string | null;
  attachments: InsightsAttachment[];
  createdAt: Date;
  editedAt: Date | null;
  /** Cosine similarity with the query, from -1 to 1 (higher is closer). */
  similarity: number;
};

/** The messages closest in meaning to a query, closest first. */
export async function searchMessages(
  db: PostgresJsDatabase,
  { vector, model, limit = DEFAULT_SEARCH_LIMIT, channelIds }: SearchOptions,
): Promise<SearchHit[]> {
  const parent = alias(conversations, 'parent_conversation');
  const distance = sql<number>`${messageEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;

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
      content: messages.content,
      replyToSourceMessageId: messages.replyToSourceMessageId,
      attachments: messages.attachments,
      createdAt: messages.createdAt,
      editedAt: messages.editedAt,
      distance: distance.mapWith(Number),
    })
    .from(messageEmbeddings)
    .innerJoin(messages, eq(messages.id, messageEmbeddings.messageId))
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

  return rows.map(({ distance, ...hit }) => ({
    ...hit,
    similarity: 1 - distance,
  }));
}
