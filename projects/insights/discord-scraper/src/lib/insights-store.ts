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
  type InsightsAttachment,
  type InsightsConversationKind,
  insightsSchema,
} from '@projects/insights-db-schema';

import {
  type KnownAuthor,
  type MappedMessage,
  type MentionSource,
} from './messages';
import { WINDOWS_FROM_START } from './windows';

const { conversations, authors, messages, messageEmbeddings, windows } =
  insightsSchema;

type Transaction = Parameters<
  Parameters<PostgresJsDatabase['transaction']>[0]
>[0];
type Executor = PostgresJsDatabase | Transaction;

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

  /**
   * Adds or updates a channel, forum or thread. Leaves `enabled` and backfill progress alone. A
   * new name or parent redoes the windows that show them in their header.
   */
  upsertConversation(input: ConversationInput): Promise<void> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({
          name: conversations.name,
          parentConversationId: conversations.parentConversationId,
        })
        .from(conversations)
        .where(conversationIs(input.id));
      await upsertConversationRow(tx, input);
      if (
        before &&
        (before.name !== input.name ||
          before.parentConversationId !== input.parentConversationId)
      ) {
        await markRenamed(tx, input.id);
      }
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

  /** Also redoes the windows that show the old name in their header. */
  renameConversation(id: string, name: string): Promise<void> {
    return this.db.transaction(async (tx) => {
      const renamed = await tx
        .update(conversations)
        .set({ name })
        .where(and(conversationIs(id), sql`${conversations.name} <> ${name}`))
        .returning({ id: conversations.sourceConversationId });
      if (renamed.length > 0) await markRenamed(tx, id);
    });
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

  /**
   * Also has the whole conversation windowed: windows are left alone while a backfill is in
   * progress, since each page it stores would otherwise redo them.
   */
  async completeBackfill(id: string): Promise<void> {
    await this.db
      .update(conversations)
      .set({
        backfillCompletedAt: new Date(),
        windowsDirtyFrom: WINDOWS_FROM_START,
        windowsDirtySeq: sql`${conversations.windowsDirtySeq} + 1`,
      })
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
   * Messages that are no longer worth embedding lose their embeddings. New messages, and changes to
   * what windows show of a message, mark its conversation's windows (and those of replies to it)
   * for redoing; storing an unchanged message again doesn't.
   */
  upsertMessages(inputs: MessageInput[]): Promise<StoredMessage[]> {
    if (inputs.length === 0) return Promise.resolve([]);
    return this.db.transaction(async (tx) => {
      const previous = new Map(
        (
          await tx
            .select({
              sourceMessageId: messages.sourceMessageId,
              conversationId: messages.conversationId,
              authorIsBot: messages.authorIsBot,
              content: messages.content,
              embedTextHash: messages.embedTextHash,
              replyToSourceMessageId: messages.replyToSourceMessageId,
              attachments: messages.attachments,
            })
            .from(messages)
            .where(
              and(
                eq(messages.source, SOURCE),
                inArray(
                  messages.sourceMessageId,
                  inputs.map((input) => input.sourceMessageId),
                ),
              ),
            )
        ).map((row) => [row.sourceMessageId, row]),
      );
      const stored = await this.upsertMessageRows(tx, inputs);

      const inputsById = new Map(
        inputs.map((input) => [input.sourceMessageId, input]),
      );
      const changed = stored.filter((row) => {
        const before = previous.get(row.sourceMessageId);
        const input = inputsById.get(row.sourceMessageId);
        return !before || !input || windowInputsDiffer(before, input);
      });
      const moved = stored.flatMap((row) => {
        const before = previous.get(row.sourceMessageId);
        return before && before.conversationId !== row.conversationId
          ? [
              {
                conversationId: before.conversationId,
                createdAt: row.createdAt,
              },
            ]
          : [];
      });
      await markWindowsDirty(tx, [...changed, ...moved]);
      await markRepliesDirty(
        tx,
        changed.map((row) => row.sourceMessageId),
      );

      const unembeddable = stored
        .filter((message) => message.embedText === null)
        .map((message) => message.id);
      if (unembeddable.length > 0) {
        await tx
          .delete(messageEmbeddings)
          .where(inArray(messageEmbeddings.messageId, unembeddable));
      }
      return stored.map(
        ({ conversationId: _, createdAt: __, ...message }) => message,
      );
    });
  }

  private upsertMessageRows(tx: Transaction, inputs: MessageInput[]) {
    return tx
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
        conversationId: messages.conversationId,
        createdAt: messages.createdAt,
        embedText: messages.embedText,
        embedTextHash: messages.embedTextHash,
      });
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

  /**
   * Deletes messages (and so their embeddings, and the windows they start or end), returning what
   * they said. Their conversations' windows, and those of replies to them, are marked for redoing.
   */
  deleteMessages(sourceMessageIds: string[]): Promise<DeletedMessage[]> {
    if (sourceMessageIds.length === 0) return Promise.resolve([]);
    return this.db.transaction(async (tx) => {
      const deleted = await tx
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
      await markWindowsDirty(tx, deleted);
      await markRepliesDirty(
        tx,
        deleted.map((message) => message.sourceMessageId),
      );
      return deleted;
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
      const rewritten: {
        sourceMessageId: string;
        conversationId: string;
        createdAt: Date;
      }[] = [];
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
          .returning({
            sourceMessageId: messages.sourceMessageId,
            conversationId: messages.conversationId,
            createdAt: messages.createdAt,
          });
        rewritten.push(...updated);
        if (updated.length > 0 && update.embedText === null) {
          unembeddable.push(id);
        }
      }
      // Windows show embed_text, so they're redone too (only the changed ones get re-embedded).
      await markWindowsDirty(tx, rewritten);
      await markRepliesDirty(
        tx,
        rewritten.map((message) => message.sourceMessageId),
      );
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
      // Deleting the messages drops their windows too; this catches any that don't end on one.
      await tx
        .delete(windows)
        .where(
          and(
            eq(windows.source, SOURCE),
            or(
              eq(windows.conversationId, channelId),
              eq(windows.parentConversationId, channelId),
            ),
          ),
        );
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

type WindowInputs = {
  conversationId: string;
  authorIsBot: boolean;
  content: string;
  embedTextHash: string | null;
  replyToSourceMessageId: string | null;
  attachments: readonly Pick<InsightsAttachment, 'filename' | 'contentType'>[];
};

/** Whether anything a window shows of a message (or where it goes) changed. */
function windowInputsDiffer(before: WindowInputs, after: WindowInputs) {
  const attachmentsKey = (row: WindowInputs) =>
    JSON.stringify(
      row.attachments.map((a) => [a.filename, a.contentType ?? null]),
    );
  return (
    before.conversationId !== after.conversationId ||
    before.authorIsBot !== after.authorIsBot ||
    before.content !== after.content ||
    before.embedTextHash !== after.embedTextHash ||
    before.replyToSourceMessageId !== after.replyToSourceMessageId ||
    attachmentsKey(before) !== attachmentsKey(after)
  );
}

/**
 * Marks each conversation's windows for redoing from its earliest changed message, and bumps its
 * dirty sequence so a windower run that read the marker before this doesn't clear it.
 */
async function markWindowsDirty(
  db: Executor,
  changes: readonly { conversationId: string; createdAt: Date }[],
): Promise<void> {
  const earliest = new Map<string, Date>();
  for (const { conversationId, createdAt } of changes) {
    const current = earliest.get(conversationId);
    if (!current || createdAt < current) {
      earliest.set(conversationId, createdAt);
    }
  }
  for (const [conversationId, from] of earliest) {
    await db
      .update(conversations)
      .set({
        // LEAST ignores the null of a conversation that's up to date.
        windowsDirtyFrom: sql`least(${conversations.windowsDirtyFrom}, ${from.toISOString()}::timestamptz)`,
        windowsDirtySeq: sql`${conversations.windowsDirtySeq} + 1`,
      })
      .where(conversationIs(conversationId));
  }
}

/** Windows quote the messages their replies point to, so a change to one redoes its replies'. */
async function markRepliesDirty(
  db: Executor,
  sourceMessageIds: readonly string[],
): Promise<void> {
  if (sourceMessageIds.length === 0) return;
  const replies = await db
    .select({
      conversationId: messages.conversationId,
      createdAt: sql<Date>`min(${messages.createdAt})`.mapWith(
        messages.createdAt,
      ),
    })
    .from(messages)
    .where(
      and(
        eq(messages.source, SOURCE),
        inArray(messages.replyToSourceMessageId, [...sourceMessageIds]),
      ),
    )
    .groupBy(messages.conversationId);
  await markWindowsDirty(db, replies);
}

async function upsertConversationRow(db: Executor, input: ConversationInput) {
  await db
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

/**
 * Every window header names its conversation and, for a thread, the thread's channel or forum: a
 * rename redoes the conversation's windows and its threads' from the start.
 */
async function markRenamed(db: Executor, id: string): Promise<void> {
  await db
    .update(conversations)
    .set({
      windowsDirtyFrom: WINDOWS_FROM_START,
      windowsDirtySeq: sql`${conversations.windowsDirtySeq} + 1`,
    })
    .where(
      and(
        eq(conversations.source, SOURCE),
        or(
          eq(conversations.sourceConversationId, id),
          eq(conversations.parentConversationId, id),
        ),
      ),
    );
}

function conversationIs(id: string) {
  return and(
    eq(conversations.source, SOURCE),
    eq(conversations.sourceConversationId, id),
  );
}
