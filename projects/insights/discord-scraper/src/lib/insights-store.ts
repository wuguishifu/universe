import { type APIUser } from 'discord.js';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsConversationKind,
  insightsSchema,
} from '@platform/postgres-db';

import {
  type KnownAuthor,
  type MappedMessage,
  type MentionSource,
} from './messages';

const { conversations, authors, messages, messageEmbeddings } = insightsSchema;

const SOURCE = 'discord' as const;

export type Conversation = typeof conversations.$inferSelect;

export type ConversationInput = {
  id: string;
  containerId: string;
  parentConversationId: string | null;
  kind: InsightsConversationKind;
  name: string;
};

export type AuthorInput = {
  containerId: string;
  userId: string;
  username: string;
  globalName: string | null;
  nickname: string | null;
  avatar: string | null;
  isBot: boolean;
};

/** A message ready to store: its mapped columns plus what to embed. */
export type MessageInput = MappedMessage & {
  embedText: string | null;
  embedTextHash: string | null;
  normalizerVersion: number;
};

export type StoredMessage = {
  id: number;
  sourceMessageId: string;
  embedText: string | null;
  embedTextHash: string | null;
};

/** What re-normalizing a stored message needs. */
export type StaleMessage = {
  id: number;
  containerId: string;
  authorIsBot: boolean;
} & MentionSource;

export type DeletedMessage = {
  sourceMessageId: string;
  conversationId: string;
  authorId: string;
  content: string;
  createdAt: Date;
};

/** Reads and writes the insights schema for the Discord indexer. */
export class InsightsStore {
  constructor(private readonly db: PostgresJsDatabase) {}

  // MARK: conversations

  /** Adds or updates a channel, forum or thread. Leaves `enabled` and backfill progress alone. */
  async upsertConversation(input: ConversationInput): Promise<void> {
    await this.db
      .insert(conversations)
      .values({
        source: SOURCE,
        sourceConversationId: input.id,
        containerId: input.containerId,
        parentConversationId: input.parentConversationId,
        kind: input.kind,
        name: input.name,
      })
      .onConflictDoUpdate({
        target: [conversations.source, conversations.sourceConversationId],
        set: {
          containerId: input.containerId,
          parentConversationId: input.parentConversationId,
          kind: input.kind,
          name: input.name,
          updatedAt: new Date(),
        },
      });
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const updated = await this.db
      .update(conversations)
      .set({ enabled })
      .where(conversationIs(id))
      .returning({ id: conversations.sourceConversationId });
    return updated.length > 0;
  }

  async renameConversation(id: string, name: string): Promise<void> {
    await this.db
      .update(conversations)
      .set({ name })
      .where(and(conversationIs(id), sql`${conversations.name} <> ${name}`));
  }

  async getConversation(id: string): Promise<Conversation | undefined> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(conversationIs(id));
    return row;
  }

  listConversations(): Promise<Conversation[]> {
    return this.db
      .select()
      .from(conversations)
      .where(eq(conversations.source, SOURCE))
      .orderBy(asc(conversations.containerId), asc(conversations.name));
  }

  /** The whitelisted channels and forums. */
  listEnabled(): Promise<Conversation[]> {
    return this.db
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.source, SOURCE), eq(conversations.enabled, true)),
      );
  }

  /** The known threads of these channels and forums. */
  listThreads(parentIds: string[]): Promise<Conversation[]> {
    if (parentIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.source, SOURCE),
          inArray(conversations.parentConversationId, parentIds),
        ),
      );
  }

  async setBackfillCursor(id: string, beforeId: string): Promise<void> {
    await this.db
      .update(conversations)
      .set({ backfillBeforeId: beforeId })
      .where(conversationIs(id));
  }

  async completeBackfill(id: string): Promise<void> {
    await this.db
      .update(conversations)
      .set({ backfillCompletedAt: new Date() })
      .where(conversationIs(id));
  }

  // MARK: authors

  async upsertAuthors(
    inputs: AuthorInput[],
    seenAt = new Date(),
  ): Promise<void> {
    if (inputs.length === 0) return;
    await this.db
      .insert(authors)
      .values(
        inputs.map((input) => ({
          source: SOURCE,
          containerId: input.containerId,
          sourceUserId: input.userId,
          username: input.username,
          globalName: input.globalName,
          nickname: input.nickname,
          avatar: input.avatar,
          isBot: input.isBot,
          leftAt: null,
          // Set here rather than by the database, so markAuthorsLeftUnlessSeenSince compares
          // times from the same clock.
          updatedAt: seenAt,
        })),
      )
      .onConflictDoUpdate({
        target: [authors.source, authors.containerId, authors.sourceUserId],
        set: {
          username: sql`excluded.username`,
          globalName: sql`excluded.global_name`,
          nickname: sql`excluded.nickname`,
          avatar: sql`excluded.avatar`,
          isBot: sql`excluded.is_bot`,
          leftAt: null,
          updatedAt: seenAt,
        },
      });
  }

  async markAuthorLeft(containerId: string, userId: string): Promise<void> {
    await this.db
      .update(authors)
      .set({ leftAt: new Date() })
      .where(
        and(
          eq(authors.source, SOURCE),
          eq(authors.containerId, containerId),
          eq(authors.sourceUserId, userId),
          isNull(authors.leftAt),
        ),
      );
  }

  /** After a full member listing: whoever it didn't update since `since` has left. */
  async markAuthorsLeftUnlessSeenSince(
    containerId: string,
    since: Date,
  ): Promise<number> {
    const left = await this.db
      .update(authors)
      .set({ leftAt: new Date() })
      .where(
        and(
          eq(authors.source, SOURCE),
          eq(authors.containerId, containerId),
          isNull(authors.leftAt),
          lt(authors.updatedAt, since),
        ),
      )
      .returning({ id: authors.sourceUserId });
    return left.length;
  }

  async findAuthors(
    containerId: string,
    userIds: Iterable<string>,
  ): Promise<Map<string, KnownAuthor>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({
        userId: authors.sourceUserId,
        username: authors.username,
        globalName: authors.globalName,
        nickname: authors.nickname,
      })
      .from(authors)
      .where(
        and(
          eq(authors.source, SOURCE),
          eq(authors.containerId, containerId),
          inArray(authors.sourceUserId, ids),
        ),
      );
    return new Map(rows.map(({ userId, ...author }) => [userId, author]));
  }

  // MARK: messages

  /**
   * Inserts or updates messages by their Discord ID, so storing one again is harmless; a copy older
   * than the stored edit is skipped, and not returned. The author name stays as first stored.
   * Messages that are no longer worth embedding lose their embeddings.
   */
  async upsertMessages(inputs: MessageInput[]): Promise<StoredMessage[]> {
    if (inputs.length === 0) return [];
    const stored = await this.db
      .insert(messages)
      .values(inputs)
      .onConflictDoUpdate({
        target: [messages.source, messages.sourceMessageId],
        set: {
          conversationId: sql`excluded.conversation_id`,
          parentConversationId: sql`excluded.parent_conversation_id`,
          authorIsBot: sql`excluded.author_is_bot`,
          type: sql`excluded.type`,
          content: sql`excluded.content`,
          replyToSourceMessageId: sql`excluded.reply_to_source_message_id`,
          attachments: sql`excluded.attachments`,
          editedAt: sql`excluded.edited_at`,
          raw: sql`excluded.raw`,
          embedText: sql`excluded.embed_text`,
          embedTextHash: sql`excluded.embed_text_hash`,
          normalizerVersion: sql`excluded.normalizer_version`,
          updatedAt: new Date(),
        },
        // A page read before an edit can be stored after it; it mustn't undo the edit. Same-age
        // copies still apply, so a rescan or newer normalizer rewrites them.
        setWhere: sql`coalesce(excluded.edited_at, '-infinity') >= coalesce(${messages.editedAt}, '-infinity')`,
      })
      .returning({
        id: messages.id,
        sourceMessageId: messages.sourceMessageId,
        embedText: messages.embedText,
        embedTextHash: messages.embedTextHash,
      });

    const unembeddable = stored
      .filter((message) => message.embedText === null)
      .map((message) => message.id);
    if (unembeddable.length > 0) {
      await this.db
        .delete(messageEmbeddings)
        .where(inArray(messageEmbeddings.messageId, unembeddable));
    }
    return stored;
  }

  /** The newest stored message of a conversation sent before `sentBefore`, where catching up starts. */
  async newestMessageId(
    conversationId: string,
    sentBefore: Date,
  ): Promise<string | undefined> {
    const [row] = await this.db
      .select({ id: messages.sourceMessageId })
      .from(messages)
      .where(
        and(
          eq(messages.source, SOURCE),
          eq(messages.conversationId, conversationId),
          lt(messages.createdAt, sentBefore),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return row?.id;
  }

  /** Deletes messages (and so their embeddings), returning what they said. */
  deleteMessages(sourceMessageIds: string[]): Promise<DeletedMessage[]> {
    if (sourceMessageIds.length === 0) return Promise.resolve([]);
    return this.db
      .delete(messages)
      .where(
        and(
          eq(messages.source, SOURCE),
          inArray(messages.sourceMessageId, sourceMessageIds),
        ),
      )
      .returning({
        sourceMessageId: messages.sourceMessageId,
        conversationId: messages.conversationId,
        authorId: messages.authorId,
        content: messages.content,
        createdAt: messages.createdAt,
      });
  }

  /** Messages whose embed_text an older normalizer wrote, oldest row first. */
  findStaleNormalized(
    normalizerVersion: number,
    limit: number,
  ): Promise<StaleMessage[]> {
    return this.db
      .select({
        id: messages.id,
        containerId: messages.containerId,
        authorIsBot: messages.authorIsBot,
        content: messages.content,
        mentions: sql<
          APIUser[]
        >`coalesce(${messages.raw}->'mentions', '[]'::jsonb)`,
      })
      .from(messages)
      .where(lt(messages.normalizerVersion, normalizerVersion))
      .orderBy(asc(messages.id))
      .limit(limit);
  }

  async updateEmbedText(
    updates: {
      id: number;
      embedText: string | null;
      embedTextHash: string | null;
      normalizerVersion: number;
    }[],
  ): Promise<void> {
    if (updates.length === 0) return;
    await this.db.transaction(async (tx) => {
      const unembeddable: number[] = [];
      for (const { id, ...update } of updates) {
        // A live edit stored since the row was read already has current embed_text; keep it.
        const updated = await tx
          .update(messages)
          .set(update)
          .where(
            and(
              eq(messages.id, id),
              lt(messages.normalizerVersion, update.normalizerVersion),
            ),
          )
          .returning({ id: messages.id });
        if (updated.length > 0 && update.embedText === null) {
          unembeddable.push(id);
        }
      }
      if (unembeddable.length > 0) {
        await tx
          .delete(messageEmbeddings)
          .where(inArray(messageEmbeddings.messageId, unembeddable));
      }
    });
  }

  /**
   * Deletes a channel's (or forum's) messages, embeddings and threads, and resets its backfill,
   * so a later backfill starts over. Its own row stays, with `enabled` as it was.
   */
  purgeChannel(channelId: string): Promise<{ messages: number }> {
    return this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(messages)
        .where(
          and(
            eq(messages.source, SOURCE),
            or(
              eq(messages.conversationId, channelId),
              eq(messages.parentConversationId, channelId),
            ),
          ),
        )
        .returning({ id: messages.id });
      await tx
        .delete(conversations)
        .where(
          and(
            eq(conversations.source, SOURCE),
            eq(conversations.parentConversationId, channelId),
          ),
        );
      await tx
        .update(conversations)
        .set({ backfillBeforeId: null, backfillCompletedAt: null })
        .where(conversationIs(channelId));
      return { messages: deleted.length };
    });
  }

  /** Stored and embedded message counts per channel or forum, threads included. */
  async countsByChannel(
    model: string | undefined,
  ): Promise<Map<string, { messages: number; embedded: number }>> {
    const channel = sql<string>`coalesce(${messages.parentConversationId}, ${messages.conversationId})`;
    const rows = await this.db
      .select({
        channelId: channel,
        messages: count(),
        embedded: model
          ? count(messageEmbeddings.messageId)
          : sql<number>`0`.mapWith(Number),
      })
      .from(messages)
      .leftJoin(
        messageEmbeddings,
        and(
          eq(messageEmbeddings.messageId, messages.id),
          eq(messageEmbeddings.model, model ?? ''),
          eq(messageEmbeddings.inputHash, messages.embedTextHash),
        ),
      )
      .where(eq(messages.source, SOURCE))
      .groupBy(channel);
    return new Map(rows.map(({ channelId, ...counts }) => [channelId, counts]));
  }
}

function conversationIs(id: string) {
  return and(
    eq(conversations.source, SOURCE),
    eq(conversations.sourceConversationId, id),
  );
}
