import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { insightsSchema } from '@projects/insights-db-schema';

import { EnvironmentService } from '../../config/environment';

const { conversations, messages, messageEmbeddings } = insightsSchema;

/** A message or window whose embed_text has no embedding from the current model yet. */
export type PendingEmbedding = {
  id: number;
  embedText: string;
  embedTextHash: string;
};

/** A vector for a message or window, by the batch's kind. */
export type EmbeddedItem = {
  id: number;
  inputHash: string;
  vector: number[];
  tokens: number;
  truncated: boolean;
};

/** insights.message_embeddings, and the bookkeeping on messages that drives the sweep. */
@Injectable()
export class EmbeddingStoreService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly environmentService: EnvironmentService,
  ) {}

  private get model() {
    return this.environmentService.environment.embeddingModel;
  }

  /**
   * Claims messages in indexed channels that need embedding (worth embedding, with no embedding of
   * their current text from the current model, not already failed with this text) and aren't
   * queued already, unless that's expired. Claiming marks them queued in the same statement, and
   * rows another claim holds are skipped, so a live enqueue and the sweep never both get a row.
   */
  async claimPending({
    ids,
    limit,
  }: {
    ids?: number[];
    limit: number;
  }): Promise<PendingEmbedding[]> {
    if (ids?.length === 0) return [];
    const claimable = this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          ids ? inArray(messages.id, ids) : undefined,
          this.needsEmbedding(),
          sql`not (${messages.embedQueuedHash} is not distinct from ${messages.embedTextHash}
            and ${messages.embedQueuedAt} > now() - make_interval(secs => ${this.leaseSeconds()}))`,
        ),
      )
      .orderBy(asc(messages.id))
      .limit(limit)
      // A row being claimed concurrently is skipped; once that claim commits, its lease excludes
      // the row (Postgres rechecks the conditions on the locked row).
      .for('update', { skipLocked: true });
    const rows = await this.db
      .update(messages)
      .set({
        embedQueuedAt: sql`now()`,
        embedQueuedHash: sql`${messages.embedTextHash}`,
      })
      .where(inArray(messages.id, claimable))
      .returning({
        id: messages.id,
        embedText: messages.embedText,
        embedTextHash: messages.embedTextHash,
      });
    // needsEmbedding() only matches rows that have both.
    return rows
      .flatMap(({ id, embedText, embedTextHash }) =>
        embedText !== null && embedTextHash !== null
          ? [{ id, embedText, embedTextHash }]
          : [],
      )
      .sort((a, b) => a.id - b.id);
  }

  /** How many messages need embedding, queued or not (failed ones aren't counted). */
  async countPending(): Promise<number> {
    const [row] = await this.db
      .select({ pending: count() })
      .from(messages)
      .where(this.needsEmbedding());
    return row?.pending ?? 0;
  }

  /**
   * Stores vectors, skipping messages that were deleted or whose text changed while they were
   * being embedded (the sweep embeds the new text). Returns the IDs it stored.
   */
  write(embedded: EmbeddedItem[]): Promise<number[]> {
    if (embedded.length === 0) return Promise.resolve([]);
    return this.db.transaction(async (tx) => {
      const current = await tx
        .select({ id: messages.id, hash: messages.embedTextHash })
        .from(messages)
        .where(
          inArray(
            messages.id,
            embedded.map((item) => item.id),
          ),
        )
        // Holds off a concurrent delete or edit until the vectors are in.
        .for('update');
      const hashes = new Map(current.map((row) => [row.id, row.hash]));
      const fresh = embedded.filter(
        (item) => hashes.get(item.id) === item.inputHash,
      );
      if (fresh.length > 0) {
        await tx
          .insert(messageEmbeddings)
          .values(
            fresh.map((item) => ({
              messageId: item.id,
              model: this.model,
              inputHash: item.inputHash,
              embedding: item.vector,
              tokens: item.tokens,
              truncated: item.truncated,
            })),
          )
          .onConflictDoUpdate({
            target: [messageEmbeddings.messageId, messageEmbeddings.model],
            set: {
              inputHash: sql`excluded.input_hash`,
              embedding: sql`excluded.embedding`,
              tokens: sql`excluded.tokens`,
              truncated: sql`excluded.truncated`,
              createdAt: new Date(),
            },
          });
      }
      // Only for messages still holding the text this batch embedded: a stale one's queued or
      // failed marker belongs to the batch for its newer text, which is still to finish.
      const ids = fresh.map((item) => item.id);
      if (ids.length > 0) {
        await tx
          .update(messages)
          .set({
            embedQueuedAt: null,
            embedQueuedHash: null,
            embedFailedAt: null,
            embedFailedHash: null,
            embedError: null,
          })
          .where(inArray(messages.id, ids));
      }
      return ids;
    });
  }

  /**
   * The sweep skips these until their text changes. Messages whose text already changed are left
   * alone: their markers belong to the batch for the newer text.
   */
  async markFailed(
    items: { id: number; inputHash: string }[],
    error: string,
  ): Promise<void> {
    if (items.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (const { id, inputHash } of items) {
        await tx
          .update(messages)
          .set({
            embedFailedAt: new Date(),
            embedFailedHash: inputHash,
            embedError: error.slice(0, 2000),
            embedQueuedAt: null,
            embedQueuedHash: null,
          })
          .where(
            and(eq(messages.id, id), eq(messages.embedTextHash, inputHash)),
          );
      }
    });
  }

  /**
   * Releases claims without recording a failure, so the next sweep queues them again. Only the
   * claim this batch made: a row claimed again since (its input changed after this lease ran out)
   * keeps that newer claim.
   */
  async release(items: { id: number; inputHash: string }[]): Promise<void> {
    if (items.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (const { id, inputHash } of items) {
        await tx
          .update(messages)
          .set({ embedQueuedAt: null, embedQueuedHash: null })
          .where(
            and(eq(messages.id, id), eq(messages.embedQueuedHash, inputHash)),
          );
      }
    });
  }

  private needsEmbedding() {
    return and(
      isNotNull(messages.embedText),
      sql`${messages.embedFailedHash} is distinct from ${messages.embedTextHash}`,
      // Channels taken off the whitelist keep what they have but aren't embedded further.
      sql`exists (
        select 1 from ${conversations}
        where ${conversations.source} = ${messages.source}
          and ${conversations.sourceConversationId} = coalesce(${messages.parentConversationId}, ${messages.conversationId})
          and ${conversations.enabled}
      )`,
      sql`not exists (
        select 1 from ${messageEmbeddings}
        where ${messageEmbeddings.messageId} = ${messages.id}
          and ${messageEmbeddings.model} = ${this.model}
          and ${messageEmbeddings.inputHash} = ${messages.embedTextHash}
      )`,
    );
  }

  private leaseSeconds() {
    return Math.ceil(this.environmentService.environment.embedLeaseMs / 1000);
  }
}
