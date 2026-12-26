import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  clipperClipJobs,
  clipperClips,
  clipperCutDescriptionCharges,
  clipperCutDescriptions,
  clipperCutEmbeddings,
  clipperCuts,
  clipperRuns,
  clipperSegments,
} from '@projects/clipper-db-schema';

import {
  DESCRIPTION_VERSION,
  hashDocument,
  searchDocument,
} from '../modules/descriptions/describe-prompt';

import { isUuid, type Tx } from './db';
import { DAY_MS, spentSince, startOfUtcDay } from './spend';

/** A cut whose description was just queued. */
export type DescribeClaim = { cutId: string; attempt: number };

/** A cut whose embedding was just queued: the text to embed, and its hash. */
export type EmbeddingClaim = DescribeClaim & {
  document: string;
  inputHash: string;
};

/** Whether to describe a cut now, and what to describe it from. */
export type DescribeStart =
  | {
      status: 'proceed';
      video: { bucket: string; key: string };
      durationSec: number | null;
      game: string | null;
      title: string;
    }
  /** This attempt already saved its description, but may not have queued its embedding. */
  | { status: 'described' }
  | { status: 'skip'; reason: string }
  | { status: 'over_cap'; spentUsd: number; resumeAt: number };

/** A current cut as `describe-cuts` sees it. */
export type BacklogCut = {
  cutId: string;
  game: string | null;
  byHand: boolean;
  described: boolean;
  /** Described, but its vector is missing or of an older text. */
  needsEmbedding: boolean;
  queued: boolean;
};

const d = clipperCutDescriptions;

/** Cuts' descriptions and vectors, for search. */
@Injectable()
export class DescriptionsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /**
   * Queues these cuts' descriptions, for those that need one: none yet, failed, or from before
   * DESCRIPTION_VERSION. One its owner wrote never does. One already queued is skipped unless
   * `requeue`, for jobs that were lost.
   */
  async claim(
    cutIds: string[],
    { requeue = false }: { requeue?: boolean } = {},
  ): Promise<DescribeClaim[]> {
    const ids = cutIds.filter(isUuid);
    if (ids.length === 0) return [];
    const needsOne = sql`(${d.editedAt} is null and (${d.failedAt} is not null or ${d.version} is null or ${d.version} < ${DESCRIPTION_VERSION}))`;
    return await this.db
      .insert(d)
      .values(ids.map((cutId) => ({ cutId, attempt: 1, queuedAt: new Date() })))
      .onConflictDoUpdate({
        target: d.cutId,
        set: {
          attempt: sql`${d.attempt} + 1`,
          queuedAt: sql`now()`,
          failedAt: null,
          error: null,
        },
        setWhere: requeue
          ? sql`(${d.queuedAt} is not null or ${needsOne})`
          : sql`(${d.queuedAt} is null and ${needsOne})`,
      })
      .returning({ cutId: d.cutId, attempt: d.attempt });
  }

  /** A clip job's current cuts. */
  async cutsOf(clipJobId: string): Promise<string[]> {
    if (!isUuid(clipJobId)) return [];
    const rows = await this.db
      .select({ cutId: clipperCuts.id })
      .from(clipperCuts)
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .where(
        and(
          eq(clipperSegments.clipJobId, clipJobId),
          isNull(clipperCuts.supersededAt),
        ),
      );
    return rows.map(({ cutId }) => cutId);
  }

  /** Called as a describe job starts. Shares the daily spend cap with analysis. */
  async start(
    cutId: string,
    attempt: number,
    dailySpendLimitUsd: number,
  ): Promise<DescribeStart> {
    if (!isUuid(cutId)) return { status: 'skip', reason: 'no such cut' };
    const [row] = await this.db
      .select({ cut: clipperCuts, game: clipperClips.game, description: d })
      .from(d)
      .innerJoin(clipperCuts, eq(d.cutId, clipperCuts.id))
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .where(and(eq(d.cutId, cutId), isNull(clipperCuts.supersededAt)));
    if (!row) return { status: 'skip', reason: 'the cut is gone or replaced' };
    const { description } = row;
    if (description.attempt !== attempt) {
      return { status: 'skip', reason: `attempt ${attempt} isn't the latest` };
    }
    if (description.queuedAt === null) {
      return description.failedAt === null
        ? { status: 'described' }
        : { status: 'skip', reason: `attempt ${attempt} already failed` };
    }
    const today = startOfUtcDay(Date.now());
    const spentUsd = await spentSince(this.db, today);
    if (spentUsd >= dailySpendLimitUsd) {
      return { status: 'over_cap', spentUsd, resumeAt: today + DAY_MS };
    }
    const { cut, game } = row;
    return {
      status: 'proceed',
      // The embed is a small copy with only the mix of every source; cuts without one are rare.
      video:
        cut.embedBucket !== null && cut.embedKey !== null
          ? { bucket: cut.embedBucket, key: cut.embedKey }
          : { bucket: cut.videoBucket, key: cut.videoKey },
      durationSec: cut.durationSec,
      game,
      title: cut.title,
    };
  }

  /** Records what a call cost, whether or not its answer could be used. */
  async addCost(cutId: string, costUsd: number): Promise<void> {
    await this.db
      .insert(clipperCutDescriptionCharges)
      .values({ cutId, costUsd });
  }

  /**
   * Saves a description and queues its embedding with it. Null, and nothing saved, if a newer one
   * has been queued since or a stalled job's twin already saved this one.
   */
  async save(
    cutId: string,
    attempt: number,
    { text, model }: { text: string; model: string },
  ): Promise<EmbeddingClaim | null> {
    return await this.db.transaction(async (tx) => {
      const row = await lock(tx, cutId);
      if (row?.attempt !== attempt) return null;
      if (row.queuedAt === null && row.failedAt === null) return null;
      await tx
        .update(d)
        .set({
          queuedAt: null,
          failedAt: null,
          error: null,
          version: DESCRIPTION_VERSION,
          model,
          text,
          describedAt: new Date(),
        })
        .where(eq(d.cutId, cutId));
      return await claimEmbedding(tx, cutId);
    });
  }

  /**
   * Records that the latest description failed for good. Only while it's waiting: a stalled job's
   * late failure mustn't undo what its replacement saved.
   */
  async fail(cutId: string, attempt: number, error: string): Promise<void> {
    await this.db
      .update(d)
      .set({ queuedAt: null, failedAt: new Date(), error })
      .where(
        and(eq(d.cutId, cutId), eq(d.attempt, attempt), isNotNull(d.queuedAt)),
      );
  }

  /** Queues a cut's embedding with its text as it is now, or null if it has no description. */
  async claimEmbedding(cutId: string): Promise<EmbeddingClaim | null> {
    if (!isUuid(cutId)) return null;
    return await this.db.transaction(async (tx) => {
      const row = await lock(tx, cutId);
      // One being described is embedded once that's saved.
      if (!row || row.text === null || row.queuedAt !== null) return null;
      return await claimEmbedding(tx, cutId);
    });
  }

  /**
   * The embedding a described cut is still waiting for, or null if it isn't. One that's marked as
   * queued keeps its attempt, and so its job ID: queueing it again does nothing if its job is there.
   */
  async resumeEmbedding(cutId: string): Promise<EmbeddingClaim | null> {
    return await this.db.transaction(async (tx) => {
      const row = await lock(tx, cutId);
      if (!row || row.queuedAt !== null) return null;
      if (row.embedQueuedAt === null) {
        return row.embedFailedAt ? await claimEmbedding(tx, cutId) : null;
      }
      const text = await embeddingText(tx, cutId);
      return text && { cutId, attempt: row.embedAttempt, ...text };
    });
  }

  /** Saves a cut's vector; false when a newer embedding has been queued since. */
  async saveEmbedding(
    cutId: string,
    attempt: number,
    { model, inputHash, vector }: SavedEmbedding,
  ): Promise<boolean> {
    return await this.db.transaction(async (tx) => {
      const row = await lock(tx, cutId);
      if (row?.embedAttempt !== attempt) return false;
      await tx
        .insert(clipperCutEmbeddings)
        .values({ cutId, model, inputHash, embedding: vector })
        .onConflictDoUpdate({
          target: [clipperCutEmbeddings.cutId, clipperCutEmbeddings.model],
          set: { inputHash, embedding: vector, createdAt: sql`now()` },
        });
      await tx
        .update(d)
        .set({ embedQueuedAt: null, embedFailedAt: null, embedError: null })
        .where(eq(d.cutId, cutId));
      return true;
    });
  }

  /** Records that the latest embedding failed for good, while it's waiting, as `fail` does. */
  async failEmbedding(
    cutId: string,
    attempt: number,
    error: string,
  ): Promise<void> {
    await this.db
      .update(d)
      .set({
        embedQueuedAt: null,
        embedFailedAt: new Date(),
        embedError: error,
      })
      .where(
        and(
          eq(d.cutId, cutId),
          eq(d.embedAttempt, attempt),
          isNotNull(d.embedQueuedAt),
        ),
      );
  }

  /** Every current cut, or one user's, newest first, and what it still needs for search. */
  async backlog({
    userId,
    model,
  }: {
    userId?: string;
    model: string;
  }): Promise<BacklogCut[]> {
    const rows = await this.db
      .select({
        cutId: clipperCuts.id,
        title: clipperCuts.title,
        game: clipperClips.game,
        source: clipperRuns.source,
        description: d,
        embeddedHash: clipperCutEmbeddings.inputHash,
      })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .innerJoin(
        clipperClipJobs,
        eq(clipperSegments.clipJobId, clipperClipJobs.id),
      )
      .innerJoin(clipperRuns, eq(clipperClipJobs.runId, clipperRuns.id))
      .leftJoin(d, eq(d.cutId, clipperCuts.id))
      .leftJoin(
        clipperCutEmbeddings,
        and(
          eq(clipperCutEmbeddings.cutId, clipperCuts.id),
          eq(clipperCutEmbeddings.model, model),
        ),
      )
      .where(
        and(
          isNull(clipperCuts.supersededAt),
          userId !== undefined ? eq(clipperClips.userId, userId) : undefined,
        ),
      )
      .orderBy(sql`${clipperCuts.id} desc`);
    return rows.map(
      ({ cutId, title, game, source, description, embeddedHash }) => {
        const described =
          description !== null &&
          description.text !== null &&
          description.failedAt === null &&
          (description.editedAt !== null ||
            (description.version ?? 0) >= DESCRIPTION_VERSION);
        return {
          cutId,
          game,
          byHand: source === 'edit',
          described,
          needsEmbedding:
            described &&
            embeddedHash !==
              hashDocument(
                searchDocument({
                  game,
                  title,
                  description: description.text ?? '',
                }),
              ),
          queued:
            description !== null &&
            (description.queuedAt !== null ||
              description.embedQueuedAt !== null),
        };
      },
    );
  }

  /** These cuts' descriptions, for the ones that have one. */
  async texts(cutIds: string[]): Promise<Map<string, string>> {
    const ids = cutIds.filter(isUuid);
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({ cutId: d.cutId, text: d.text })
      .from(d)
      .where(inArray(d.cutId, ids));
    return new Map(
      rows.flatMap(({ cutId, text }) => (text === null ? [] : [[cutId, text]])),
    );
  }
}

type SavedEmbedding = { model: string; inputHash: string; vector: number[] };

async function lock(tx: Tx, cutId: string) {
  const [row] = await tx
    .select()
    .from(d)
    .where(eq(d.cutId, cutId))
    .for('no key update');
  return row;
}

/** What a described cut is embedded as now, and its hash. */
async function embeddingText(
  tx: Tx,
  cutId: string,
): Promise<Pick<EmbeddingClaim, 'document' | 'inputHash'> | null> {
  const [parts] = await tx
    .select({
      title: clipperCuts.title,
      game: clipperClips.game,
      description: d.text,
    })
    .from(clipperCuts)
    .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
    .innerJoin(d, eq(d.cutId, clipperCuts.id))
    .where(eq(clipperCuts.id, cutId));
  if (!parts || parts.description === null) return null;
  const document = searchDocument({ ...parts, description: parts.description });
  return { document, inputHash: hashDocument(document) };
}

/** Queues the cut's embedding with its text as it is now; its row is already locked. */
async function claimEmbedding(
  tx: Tx,
  cutId: string,
): Promise<EmbeddingClaim | null> {
  const text = await embeddingText(tx, cutId);
  if (!text) return null;
  const [claimed] = await tx
    .update(d)
    .set({
      embedAttempt: sql`${d.embedAttempt} + 1`,
      embedQueuedAt: new Date(),
      embedFailedAt: null,
      embedError: null,
    })
    .where(eq(d.cutId, cutId))
    .returning({ attempt: d.embedAttempt });
  return claimed ? { cutId, attempt: claimed.attempt, ...text } : null;
}

/**
 * Sets a cut's description to what its owner wrote (`text`; undefined leaves it), and returns what
 * it is now. Saving the AI's as it is makes it the owner's too. The attempt goes up, so one that's
 * being written by Gemini is dropped when it's done.
 */
export async function updateDescription(
  tx: Tx,
  cutId: string,
  text: string | undefined,
): Promise<{ text: string | null; needsEmbedding: boolean }> {
  const row = await lock(tx, cutId);
  const before = row?.text ?? null;
  if (text === undefined || (text === before && row?.editedAt)) {
    return { text: before, needsEmbedding: false };
  }
  const edited = {
    text,
    editedAt: new Date(),
    queuedAt: null,
    failedAt: null,
    error: null,
  };
  await tx
    .insert(d)
    .values({ cutId, ...edited })
    .onConflictDoUpdate({
      target: d.cutId,
      set: { ...edited, attempt: sql`${d.attempt} + 1` },
    });
  // A rename during a description is embedded along with it, which now won't happen.
  const cancelled = row != null && row.queuedAt !== null;
  return { text, needsEmbedding: text !== before || cancelled };
}
