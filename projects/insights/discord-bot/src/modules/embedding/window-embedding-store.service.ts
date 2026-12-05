import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { insightsSchema } from '@projects/insights-db-schema';
import { SESSION_GAP_MS } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';

import {
  type EmbeddedItem,
  type PendingEmbedding,
} from './embedding-store.service';

const { conversations, windows, windowEmbeddings } = insightsSchema;

/**
 * insights.window_embeddings, and the bookkeeping on windows that drives the sweep: the same as
 * EmbeddingStoreService does for messages.
 */
@Injectable()
export class WindowEmbeddingStoreService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly environmentService: EnvironmentService,
  ) {}

  private get model() {
    return this.environmentService.environment.embeddingModel;
  }

  /**
   * Claims windows that need embedding and aren't queued already (unless that's expired), marking
   * them queued in the same statement, as EmbeddingStoreService.claimPending does for messages.
   */
  async claimPending({
    limit,
  }: {
    limit: number;
  }): Promise<PendingEmbedding[]> {
    if (limit <= 0) return [];
    const claimable = this.db
      .select({ id: windows.id })
      .from(windows)
      .where(
        and(
          this.needsEmbedding(),
          sql`not (${windows.embedQueuedHash} is not distinct from ${windows.embedTextHash}
            and ${windows.embedQueuedAt} > now() - make_interval(secs => ${this.leaseSeconds()}))`,
        ),
      )
      .orderBy(asc(windows.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    const rows = await this.db
      .update(windows)
      .set({
        embedQueuedAt: sql`now()`,
        embedQueuedHash: sql`${windows.embedTextHash}`,
      })
      .where(inArray(windows.id, claimable))
      .returning({
        id: windows.id,
        embedText: windows.embedText,
        embedTextHash: windows.embedTextHash,
      });
    return rows.sort((a, b) => a.id - b.id);
  }

  /** How many windows need embedding, queued or not (failed ones aren't counted). */
  async countPending(): Promise<number> {
    const [row] = await this.db
      .select({ pending: count() })
      .from(windows)
      .where(this.needsEmbedding());
    return row?.pending ?? 0;
  }

  /**
   * Stores vectors, skipping windows that were deleted or redone while they were being embedded
   * (the sweep embeds the new text). Returns the IDs it stored.
   */
  write(embedded: EmbeddedItem[]): Promise<number[]> {
    if (embedded.length === 0) return Promise.resolve([]);
    return this.db.transaction(async (tx) => {
      const current = await tx
        .select({ id: windows.id, hash: windows.embedTextHash })
        .from(windows)
        .where(
          inArray(
            windows.id,
            embedded.map((item) => item.id),
          ),
        )
        .for('update');
      const hashes = new Map(current.map((row) => [row.id, row.hash]));
      const fresh = embedded.filter(
        (item) => hashes.get(item.id) === item.inputHash,
      );
      if (fresh.length > 0) {
        await tx
          .insert(windowEmbeddings)
          .values(
            fresh.map((item) => ({
              windowId: item.id,
              model: this.model,
              inputHash: item.inputHash,
              embedding: item.vector,
              tokens: item.tokens,
              truncated: item.truncated,
            })),
          )
          .onConflictDoUpdate({
            target: [windowEmbeddings.windowId, windowEmbeddings.model],
            set: {
              inputHash: sql`excluded.input_hash`,
              embedding: sql`excluded.embedding`,
              tokens: sql`excluded.tokens`,
              truncated: sql`excluded.truncated`,
              createdAt: new Date(),
            },
          });
      }
      const ids = fresh.map((item) => item.id);
      if (ids.length > 0) {
        await tx
          .update(windows)
          .set({
            embedQueuedAt: null,
            embedQueuedHash: null,
            embedFailedAt: null,
            embedFailedHash: null,
            embedError: null,
          })
          .where(inArray(windows.id, ids));
      }
      return ids;
    });
  }

  /** The sweep skips these until their text changes. */
  async markFailed(
    items: { id: number; inputHash: string }[],
    error: string,
  ): Promise<void> {
    if (items.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (const { id, inputHash } of items) {
        await tx
          .update(windows)
          .set({
            embedFailedAt: new Date(),
            embedFailedHash: inputHash,
            embedError: error.slice(0, 2000),
            embedQueuedAt: null,
            embedQueuedHash: null,
          })
          .where(and(eq(windows.id, id), eq(windows.embedTextHash, inputHash)));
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
          .update(windows)
          .set({ embedQueuedAt: null, embedQueuedHash: null })
          .where(
            and(eq(windows.id, id), eq(windows.embedQueuedHash, inputHash)),
          );
      }
    });
  }

  private needsEmbedding() {
    return and(
      sql`${windows.embedFailedHash} is distinct from ${windows.embedTextHash}`,
      // The last window of a session can still grow; it waits until it's full or the session has
      // been quiet for the session gap, rather than being re-embedded with every new message.
      sql`(${windows.complete} or ${windows.lastCreatedAt} < now() - make_interval(secs => ${SESSION_GAP_MS / 1000}))`,
      sql`exists (
        select 1 from ${conversations}
        where ${conversations.source} = ${windows.source}
          and ${conversations.sourceConversationId} = coalesce(${windows.parentConversationId}, ${windows.conversationId})
          and ${conversations.enabled}
      )`,
      sql`not exists (
        select 1 from ${windowEmbeddings}
        where ${windowEmbeddings.windowId} = ${windows.id}
          and ${windowEmbeddings.model} = ${this.model}
          and ${windowEmbeddings.inputHash} = ${windows.embedTextHash}
      )`,
    );
  }

  private leaseSeconds() {
    return Math.ceil(this.environmentService.environment.embedLeaseMs / 1000);
  }
}
