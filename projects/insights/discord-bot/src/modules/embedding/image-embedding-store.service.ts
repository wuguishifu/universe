import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { insightsSchema } from '@projects/insights-db-schema';

import { EnvironmentService } from '../../config/environment';

import { type EmbeddedItem } from './embedding-store.service';

const { conversations, messages, images, imageEmbeddings } = insightsSchema;

/** A copied image with no embedding of its current master from the current image model yet. */
export type PendingImage = {
  id: number;
  objectKey: string;
  masterSha256: string;
};

/**
 * insights.image_embeddings, and the bookkeeping on images that drives the sweep: the same as
 * EmbeddingStoreService does for messages, with the master's SHA-256 as the input's hash.
 */
@Injectable()
export class ImageEmbeddingStoreService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly environmentService: EnvironmentService,
  ) {}

  private get model() {
    return this.environmentService.environment.imageEmbeddingModel;
  }

  /**
   * Claims copied images that need embedding and aren't queued already (unless that's expired),
   * marking them queued in the same statement, as EmbeddingStoreService.claimPending does.
   */
  async claimPending({ limit }: { limit: number }): Promise<PendingImage[]> {
    if (limit <= 0) return [];
    const claimable = this.db
      .select({ id: images.id })
      .from(images)
      .where(
        and(
          this.needsEmbedding(),
          sql`not (${images.embedQueuedHash} is not distinct from ${images.masterSha256}
            and ${images.embedQueuedAt} > now() - make_interval(secs => ${this.leaseSeconds()}))`,
        ),
      )
      .orderBy(asc(images.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    const rows = await this.db
      .update(images)
      .set({
        embedQueuedAt: sql`now()`,
        embedQueuedHash: sql`${images.masterSha256}`,
      })
      .where(inArray(images.id, claimable))
      .returning({
        id: images.id,
        objectKey: images.objectKey,
        masterSha256: images.masterSha256,
      });
    // needsEmbedding() only matches copied images, which have one.
    return rows
      .flatMap(({ masterSha256, ...row }) =>
        masterSha256 !== null ? [{ ...row, masterSha256 }] : [],
      )
      .sort((a, b) => a.id - b.id);
  }

  /** How many copied images need embedding, queued or not (failed ones aren't counted). */
  async countPending(): Promise<number> {
    const [row] = await this.db
      .select({ pending: count() })
      .from(images)
      .where(this.needsEmbedding());
    return row?.pending ?? 0;
  }

  /**
   * Stores vectors, skipping images that were deleted or copied again while they were being
   * embedded (the sweep embeds the new copy). Returns the IDs it stored.
   */
  write(embedded: EmbeddedItem[]): Promise<number[]> {
    if (embedded.length === 0) return Promise.resolve([]);
    return this.db.transaction(async (tx) => {
      const current = await tx
        .select({ id: images.id, hash: images.masterSha256 })
        .from(images)
        .where(
          inArray(
            images.id,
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
          .insert(imageEmbeddings)
          .values(
            fresh.map((item) => ({
              imageId: item.id,
              model: this.model,
              inputHash: item.inputHash,
              embedding: item.vector,
              tokens: item.tokens,
            })),
          )
          .onConflictDoUpdate({
            target: [imageEmbeddings.imageId, imageEmbeddings.model],
            set: {
              inputHash: sql`excluded.input_hash`,
              embedding: sql`excluded.embedding`,
              tokens: sql`excluded.tokens`,
              createdAt: new Date(),
            },
          });
      }
      const ids = fresh.map((item) => item.id);
      if (ids.length > 0) {
        await tx
          .update(images)
          .set({
            embedQueuedAt: null,
            embedQueuedHash: null,
            embedFailedAt: null,
            embedFailedHash: null,
            embedError: null,
          })
          .where(inArray(images.id, ids));
      }
      return ids;
    });
  }

  /** The sweep skips these until they're copied again. */
  async markFailed(
    items: { id: number; inputHash: string }[],
    error: string,
  ): Promise<void> {
    if (items.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (const { id, inputHash } of items) {
        await tx
          .update(images)
          .set({
            embedFailedAt: new Date(),
            embedFailedHash: inputHash,
            embedError: error.slice(0, 2000),
            embedQueuedAt: null,
            embedQueuedHash: null,
          })
          .where(and(eq(images.id, id), eq(images.masterSha256, inputHash)));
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
          .update(images)
          .set({ embedQueuedAt: null, embedQueuedHash: null })
          .where(and(eq(images.id, id), eq(images.embedQueuedHash, inputHash)));
      }
    });
  }

  private needsEmbedding() {
    return and(
      isNotNull(images.masterSha256),
      sql`${images.embedFailedHash} is distinct from ${images.masterSha256}`,
      // Channels taken off the whitelist keep what they have but aren't embedded further.
      sql`exists (
        select 1 from ${messages}
        join ${conversations}
          on ${conversations.source} = ${messages.source}
          and ${conversations.sourceConversationId} = coalesce(${messages.parentConversationId}, ${messages.conversationId})
        where ${messages.id} = ${images.messageId}
          and ${conversations.enabled}
      )`,
      sql`not exists (
        select 1 from ${imageEmbeddings}
        where ${imageEmbeddings.imageId} = ${images.id}
          and ${imageEmbeddings.model} = ${this.model}
          and ${imageEmbeddings.inputHash} = ${images.masterSha256}
      )`,
    );
  }

  private leaseSeconds() {
    return Math.ceil(this.environmentService.environment.embedLeaseMs / 1000);
  }
}
