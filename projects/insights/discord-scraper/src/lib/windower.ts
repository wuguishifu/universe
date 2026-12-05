import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { insightsSchema } from '@projects/insights-db-schema';

import { hashEmbedText } from './normalize';
import { readableTexts } from './readable-text';
import {
  cutConversation,
  lastSessionStart,
  type ReplyTarget,
  SESSION_GAP_MS,
  type WindowDraft,
  WINDOWER_VERSION,
  type WindowHeader,
  type WindowMessage,
  WINDOWS_FROM_START,
} from './windows';

const { conversations, messages, windows } = insightsSchema;

type Transaction = Parameters<
  Parameters<PostgresJsDatabase['transaction']>[0]
>[0];

const SOURCE = 'discord' as const;

/** Rows read per query while looking back for where a session starts. */
const SESSION_LOOKBACK_PAGE = 500;
/** Rows per insert, and IDs per `IN` list. */
const WRITE_BATCH = 500;
/**
 * Messages read per query while redoing a conversation, so redoing a long history from the start
 * holds a page and the session it ends in, not the whole history.
 */
const LOAD_PAGE = 2000;

/** A conversation whose windows need redoing. */
export type DirtyConversation = {
  conversationId: string;
  name: string;
  parentConversationId: string | null;
  parentName: string | null;
  dirtyFrom: Date;
  dirtySeq: number;
};

export type RewindowResult = {
  upserted: number;
  deleted: number;
  unchanged: number;
  /** False when the conversation changed meanwhile, so it stays marked and is redone next time. */
  cleared: boolean;
};

/**
 * Keeps insights.windows in step with insights.messages. InsightsStore marks a conversation dirty
 * (windows_dirty_from) whenever a message changes; this redoes the windows of each dirty
 * conversation from the session holding that time onward, writes only the ones that changed, and
 * clears the marker if nothing touched it meanwhile. How windows are cut is in `windows.ts`.
 */
export class Windower {
  constructor(private readonly db: PostgresJsDatabase) {}

  /**
   * Conversations to redo, earliest marker first. Left out: conversations with a backfill in
   * progress (it marks them from the start once it finishes), and channels taken off the
   * whitelist, with their threads.
   */
  async findDirty(limit: number): Promise<DirtyConversation[]> {
    const parent = alias(conversations, 'parent');
    const rows = await this.db
      .select({
        conversationId: conversations.sourceConversationId,
        name: conversations.name,
        parentConversationId: conversations.parentConversationId,
        parentName: parent.name,
        dirtyFrom: conversations.windowsDirtyFrom,
        dirtySeq: conversations.windowsDirtySeq,
      })
      .from(conversations)
      .leftJoin(
        parent,
        and(
          eq(parent.source, conversations.source),
          eq(parent.sourceConversationId, conversations.parentConversationId),
        ),
      )
      .where(dirtyAndReady(parent.enabled))
      .orderBy(asc(conversations.windowsDirtyFrom))
      .limit(limit);
    return rows.flatMap(({ dirtyFrom, ...row }) =>
      dirtyFrom ? [{ ...row, dirtyFrom }] : [],
    );
  }

  /** How many conversations `findDirty` would return with no limit. */
  async countDirty(): Promise<number> {
    const parent = alias(conversations, 'parent');
    const [row] = await this.db
      .select({ dirty: count() })
      .from(conversations)
      .leftJoin(
        parent,
        and(
          eq(parent.source, conversations.source),
          eq(parent.sourceConversationId, conversations.parentConversationId),
        ),
      )
      .where(dirtyAndReady(parent.enabled));
    return row?.dirty ?? 0;
  }

  /**
   * Marks every conversation with windows from another WINDOWER_VERSION for redoing from the
   * start. Returns how many it marked.
   */
  async markOutdated(): Promise<number> {
    const marked = await this.db
      .update(conversations)
      .set({
        windowsDirtyFrom: WINDOWS_FROM_START,
        windowsDirtySeq: sql`${conversations.windowsDirtySeq} + 1`,
      })
      .where(
        and(
          eq(conversations.source, SOURCE),
          sql`exists (
            select 1 from ${windows}
            where ${windows.source} = ${conversations.source}
              and ${windows.conversationId} = ${conversations.sourceConversationId}
              and ${windows.windowerVersion} <> ${WINDOWER_VERSION}
          )`,
        ),
      )
      .returning({ id: conversations.sourceConversationId });
    return marked.length;
  }

  /** Redoes one conversation's windows from its marker onward, a page of sessions at a time. */
  async rewindow(conversation: DirtyConversation): Promise<RewindowResult> {
    const { conversationId } = conversation;
    const from = await this.sessionStart(
      conversationId,
      conversation.dirtyFrom,
    );
    const header: WindowHeader = {
      conversationName: conversation.name,
      parentName: conversation.parentName,
    };

    return this.db.transaction(async (tx) => {
      // A window can't straddle `from` (it starts a session), so these are all it replaces.
      const existing = await tx
        .select({
          id: windows.id,
          firstMessageId: windows.firstMessageId,
          lastMessageId: windows.lastMessageId,
          messageCount: windows.messageCount,
          complete: windows.complete,
          embedTextHash: windows.embedTextHash,
          windowerVersion: windows.windowerVersion,
        })
        .from(windows)
        .where(
          and(
            eq(windows.source, SOURCE),
            eq(windows.conversationId, conversationId),
            sql`${windows.lastCreatedAt} >= ${from.toISOString()}::timestamptz`,
          ),
        );
      const existingByFirst = new Map(
        existing.map((row) => [row.firstMessageId, row]),
      );
      const kept = new Set<number>();
      let upserted = 0;
      let unchanged = 0;

      for await (const sessions of this.sessionPages(conversationId, from)) {
        const targets = await this.loadReplyTargets(sessions);
        const drafts = cutConversation(sessions, header, targets).map(
          (draft) => ({
            ...draft,
            embedTextHash: hashEmbedText(draft.embedText),
          }),
        );
        const changed = drafts.filter((draft) => {
          const row = existingByFirst.get(draft.firstMessageId);
          return !row || differs(row, draft);
        });
        for (const draft of drafts) kept.add(draft.firstMessageId);
        await this.writeWindows(tx, conversation, changed);
        upserted += changed.length;
        unchanged += drafts.length - changed.length;
      }

      const stale = existing
        .filter((row) => !kept.has(row.firstMessageId))
        .map((row) => row.id);
      for (const ids of chunks(stale, WRITE_BATCH)) {
        await tx.delete(windows).where(inArray(windows.id, ids));
      }

      const cleared = await tx
        .update(conversations)
        .set({ windowsDirtyFrom: null })
        .where(
          and(
            eq(conversations.source, SOURCE),
            eq(conversations.sourceConversationId, conversationId),
            eq(conversations.windowsDirtySeq, conversation.dirtySeq),
          ),
        )
        .returning({ id: conversations.sourceConversationId });

      return {
        upserted,
        deleted: stale.length,
        unchanged,
        cleared: cleared.length > 0,
      };
    });
  }

  private async writeWindows(
    tx: Transaction,
    conversation: DirtyConversation,
    changed: (WindowDraft & { embedTextHash: string })[],
  ): Promise<void> {
    const { conversationId } = conversation;
    for (const batch of chunks(changed, WRITE_BATCH)) {
      await tx
        .insert(windows)
        .values(
          batch.map((draft) => ({
            source: SOURCE,
            conversationId,
            parentConversationId: conversation.parentConversationId,
            ...draft,
            windowerVersion: WINDOWER_VERSION,
          })),
        )
        .onConflictDoUpdate({
          target: windows.firstMessageId,
          set: {
            conversationId: sql`excluded.conversation_id`,
            parentConversationId: sql`excluded.parent_conversation_id`,
            lastMessageId: sql`excluded.last_message_id`,
            firstCreatedAt: sql`excluded.first_created_at`,
            lastCreatedAt: sql`excluded.last_created_at`,
            messageCount: sql`excluded.message_count`,
            complete: sql`excluded.complete`,
            embedText: sql`excluded.embed_text`,
            embedTextHash: sql`excluded.embed_text_hash`,
            windowerVersion: sql`excluded.windower_version`,
            updatedAt: new Date(),
          },
        });
    }
  }

  /**
   * The conversation's messages that get lines, from `from` on, as runs of whole sessions: each
   * page's last session is held back until the next page shows where it ends.
   */
  private async *sessionPages(
    conversationId: string,
    from: Date,
  ): AsyncGenerator<WindowMessage[]> {
    let carried: WindowMessage[] = [];
    let after: { createdAt: Date; id: number } | undefined;
    for (;;) {
      const page = await this.loadMessages(conversationId, from, after);
      const buffered = [...carried, ...page];
      const last = page.at(-1);
      if (!last || page.length < LOAD_PAGE) {
        if (buffered.length > 0) yield buffered;
        return;
      }
      after = last;
      const split = lastSessionStart(buffered);
      if (split > 0) yield buffered.slice(0, split);
      carried = buffered.slice(split);
    }
  }

  /**
   * Where the session holding `at` starts: the first message after the last gap of SESSION_GAP_MS
   * or more before `at`, among messages that get lines (bots' and empty ones don't count, as in
   * `isWindowLine`). With no messages at or before `at`, `at` itself.
   */
  private async sessionStart(conversationId: string, at: Date): Promise<Date> {
    let start = at;
    let cursor: { createdAt: Date; id: number } | undefined;
    for (;;) {
      const rows = await this.db
        .select({ id: messages.id, createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.source, SOURCE),
            eq(messages.conversationId, conversationId),
            windowLine(),
            cursor
              ? sql`(${messages.createdAt}, ${messages.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id})`
              : sql`${messages.createdAt} <= ${at.toISOString()}::timestamptz`,
          ),
        )
        // As messages_conversation_created_at_idx is ordered, so Postgres walks it.
        .orderBy(
          sql`${messages.createdAt} desc nulls last`,
          sql`${messages.id} desc`,
        )
        .limit(SESSION_LOOKBACK_PAGE);

      for (const row of rows) {
        if (start.getTime() - row.createdAt.getTime() >= SESSION_GAP_MS) {
          return start;
        }
        start = row.createdAt;
      }
      const last = rows.at(-1);
      if (!last || rows.length < SESSION_LOOKBACK_PAGE) return start;
      cursor = last;
    }
  }

  /**
   * Up to LOAD_PAGE of the conversation's messages that get lines, from `from` on (and after
   * `after`), in the order they were sent.
   */
  private async loadMessages(
    conversationId: string,
    from: Date,
    after: { createdAt: Date; id: number } | undefined,
  ): Promise<WindowMessage[]> {
    const rows = await this.db
      .select({
        id: messages.id,
        sourceMessageId: messages.sourceMessageId,
        source: messages.source,
        containerId: messages.containerId,
        createdAt: messages.createdAt,
        authorName: messages.authorName,
        authorIsBot: messages.authorIsBot,
        content: messages.content,
        embedText: messages.embedText,
        attachments: messages.attachments,
        replyToSourceMessageId: messages.replyToSourceMessageId,
      })
      .from(messages)
      .where(
        and(
          eq(messages.source, SOURCE),
          eq(messages.conversationId, conversationId),
          windowLine(),
          sql`${messages.createdAt} >= ${from.toISOString()}::timestamptz`,
          after
            ? sql`(${messages.createdAt}, ${messages.id}) > (${after.createdAt.toISOString()}::timestamptz, ${after.id})`
            : undefined,
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(LOAD_PAGE);
    const texts = await readableTexts(this.db, rows);
    return rows.map((row, index) => ({
      id: row.id,
      sourceMessageId: row.sourceMessageId,
      createdAt: row.createdAt,
      authorName: row.authorName,
      authorIsBot: row.authorIsBot,
      content: row.content,
      text: texts[index] ?? row.content,
      attachments: row.attachments,
      replyToSourceMessageId: row.replyToSourceMessageId,
    }));
  }

  /** The messages these reply to, wherever they were sent (bots' included). */
  private async loadReplyTargets(
    replies: readonly WindowMessage[],
  ): Promise<Map<string, ReplyTarget>> {
    const ids = [
      ...new Set(
        replies.flatMap((message) =>
          message.replyToSourceMessageId
            ? [message.replyToSourceMessageId]
            : [],
        ),
      ),
    ];
    const targets = new Map<string, ReplyTarget>();
    for (const batch of chunks(ids, WRITE_BATCH)) {
      const rows = await this.db
        .select({
          sourceMessageId: messages.sourceMessageId,
          source: messages.source,
          containerId: messages.containerId,
          authorName: messages.authorName,
          content: messages.content,
          embedText: messages.embedText,
          attachments: messages.attachments,
        })
        .from(messages)
        .where(
          and(
            eq(messages.source, SOURCE),
            inArray(messages.sourceMessageId, batch),
          ),
        );
      const texts = await readableTexts(this.db, rows);
      rows.forEach((row, index) => {
        targets.set(row.sourceMessageId, {
          authorName: row.authorName,
          text: texts[index] ?? row.content,
          attachments: row.attachments,
        });
      });
    }
    return targets;
  }
}

/**
 * Marked, not mid-backfill, and in a whitelisted channel (`parentEnabled`: the parent's `enabled`,
 * for threads).
 */
function dirtyAndReady(parentEnabled: SQLWrapper) {
  return and(
    eq(conversations.source, SOURCE),
    isNotNull(conversations.windowsDirtyFrom),
    sql`(${conversations.backfillBeforeId} is null or ${conversations.backfillCompletedAt} is not null)`,
    sql`(${conversations.enabled} or ${parentEnabled} is true)`,
  );
}

/** The SQL side of `isWindowLine`. */
function windowLine() {
  return sql`(not ${messages.authorIsBot} and (${messages.content} ~ '\\S' or jsonb_array_length(${messages.attachments}) > 0))`;
}

function differs(
  row: Pick<WindowDraft, 'lastMessageId' | 'messageCount' | 'complete'> & {
    embedTextHash: string;
    windowerVersion: number;
  },
  draft: WindowDraft & { embedTextHash: string },
): boolean {
  return (
    row.lastMessageId !== draft.lastMessageId ||
    row.messageCount !== draft.messageCount ||
    row.complete !== draft.complete ||
    row.embedTextHash !== draft.embedTextHash ||
    row.windowerVersion !== WINDOWER_VERSION
  );
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}
