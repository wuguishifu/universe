import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  type InsightsImageKind,
  insightsSchema,
} from '@projects/insights-db-schema';

import { EnvironmentService } from '../../config/environment';

const { conversations, messages, images } = insightsSchema;

/** An image claimed for copying. */
export type ImageToCopy = {
  id: number;
  kind: InsightsImageKind;
  sourceUrl: string;
  objectKey: string;
};

/** The bookkeeping on insights.images that drives the copier. */
@Injectable()
export class ImageCopyStoreService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * Claims images in indexed channels that haven't been copied (or failed to be) and aren't being
   * copied already, unless that's expired, marking them in the same statement. Rows another claim
   * holds are skipped, as with embedding claims.
   */
  async claim(limit: number): Promise<ImageToCopy[]> {
    const claimable = this.db
      .select({ id: images.id })
      .from(images)
      .where(
        and(
          this.needsCopy(),
          sql`not coalesce(${images.copyQueuedAt} > now() - make_interval(secs => ${this.leaseSeconds()}), false)`,
        ),
      )
      .orderBy(asc(images.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    const rows = await this.db
      .update(images)
      .set({ copyQueuedAt: sql`now()` })
      .where(inArray(images.id, claimable))
      .returning({
        id: images.id,
        kind: images.kind,
        sourceUrl: images.sourceUrl,
        objectKey: images.objectKey,
      });
    return rows.sort((a, b) => a.id - b.id);
  }

  /**
   * Records a copy, which the sweep then embeds. False if the image was deleted meanwhile (its
   * message deleted or edited), in which case the caller deletes what it uploaded.
   */
  async markCopied(id: number, masterSha256: string): Promise<boolean> {
    const updated = await this.db
      .update(images)
      .set({
        masterSha256,
        copiedAt: sql`now()`,
        copyQueuedAt: null,
        copyFailedAt: null,
        copyError: null,
      })
      .where(eq(images.id, id))
      .returning({ id: images.id });
    return updated.length > 0;
  }

  /**
   * Whether any image row still has this object key. Keys come from the message and image IDs, so
   * a row deleted and added again (an embed hidden and shown) gets the same key as before.
   */
  async objectKeyInUse(objectKey: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: images.id })
      .from(images)
      .where(eq(images.objectKey, objectKey))
      .limit(1);
    return row !== undefined;
  }

  /** It isn't tried again (it's gone from Discord, or isn't an image). */
  async markFailed(id: number, error: string): Promise<void> {
    await this.db
      .update(images)
      .set({
        copyFailedAt: sql`now()`,
        copyError: error.slice(0, 2000),
        copyQueuedAt: null,
      })
      .where(eq(images.id, id));
  }

  /** How many images still need copying (failed ones aren't counted). */
  async countPending(): Promise<number> {
    const [row] = await this.db
      .select({ pending: count() })
      .from(images)
      .where(this.needsCopy());
    return row?.pending ?? 0;
  }

  private needsCopy() {
    return and(
      isNull(images.copiedAt),
      isNull(images.copyFailedAt),
      // Channels taken off the whitelist keep what they have but aren't copied further.
      sql`exists (
        select 1 from ${messages}
        join ${conversations}
          on ${conversations.source} = ${messages.source}
          and ${conversations.sourceConversationId} = coalesce(${messages.parentConversationId}, ${messages.conversationId})
        where ${messages.id} = ${images.messageId}
          and ${conversations.enabled}
      )`,
    );
  }

  private leaseSeconds() {
    return Math.ceil(this.environmentService.environment.embedLeaseMs / 1000);
  }
}
