import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  clipperClips,
  clipperCutEmbeddings,
  clipperCuts,
  clipperCutTranscripts,
  clipperSegments,
  clipperSettings,
  type ClipperTranscriptSpan,
} from '@projects/clipper-db-schema';

import {
  hashDocument,
  indexDocument,
  type IndexState,
  TRANSCRIPT_VERSION,
} from '../modules/indexing/index-document';

import { isUuid, type Tx } from './db';

/** A cut whose transcription was just queued: what its transcription job needs. */
export type TranscriptClaim = {
  cutId: string;
  attempt: number;
  video: { bucket: string; key: string };
  game: string | null;
};

/** A cut whose embedding was just queued: the text to embed, and its hash. */
export type EmbeddingClaim = {
  cutId: string;
  attempt: number;
  document: string;
  inputHash: string;
};

export type SavedTranscript = {
  model: string;
  language: string;
  text: string;
  segments: ClipperTranscriptSpan[];
  words: ClipperTranscriptSpan[] | null;
};

export type SavedEmbedding = {
  model: string;
  vector: number[];
  tokens: number;
  truncated: boolean;
};

/** A current cut as `index-cuts` sees it: what's stored, and what its text is now. */
export type BacklogCut = {
  cutId: string;
  transcript: {
    queuedAt: Date | null;
    failedAt: Date | null;
    version: number | null;
    text: string | null;
    embedQueuedAt: Date | null;
    embedQueuedHash: string | null;
    embedFailedAt: Date | null;
  } | null;
  /** The hash of what its vector from the model searches use embedded, if it has one. */
  embeddedHash: string | null;
  /** Its text's hash now, once it has a transcript. */
  currentHash: string | null;
};

/**
 * Cuts' transcripts and vectors, for search. Indexing comes after the pipeline and never holds it
 * up. Each queueing raises the row's attempt, and a result is saved only if it's the latest
 * attempt's, so a slow job can't overwrite a newer one.
 */
@Injectable()
export class IndexStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** The current cuts a clip job made, which finalize indexes once the clip is ready. */
  async currentCutIds(clipJobId: string): Promise<string[]> {
    if (!isUuid(clipJobId)) return [];
    const rows = await this.db
      .select({ id: clipperCuts.id })
      .from(clipperCuts)
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .where(
        and(
          eq(clipperSegments.clipJobId, clipJobId),
          isNull(clipperCuts.supersededAt),
        ),
      );
    return rows.map((row) => row.id);
  }

  /**
   * Queues these cuts' transcriptions, if they need one: no row yet, failed, or transcribed before
   * TRANSCRIPT_VERSION. One already queued is skipped (so a retried finalize queues nothing twice)
   * unless `requeue`, for jobs lost before they ran.
   */
  async claimTranscripts(
    cutIds: string[],
    { requeue = false }: { requeue?: boolean } = {},
  ): Promise<TranscriptClaim[]> {
    const ids = cutIds.filter(isUuid);
    if (ids.length === 0) return [];
    const t = clipperCutTranscripts;
    const needsOne = sql`(${t.failedAt} is not null or ${t.version} is null or ${t.version} < ${TRANSCRIPT_VERSION})`;
    const claimed = await this.db
      .insert(t)
      .values(ids.map((cutId) => ({ cutId, attempt: 1, queuedAt: new Date() })))
      .onConflictDoUpdate({
        target: t.cutId,
        set: {
          attempt: sql`${t.attempt} + 1`,
          queuedAt: sql`now()`,
          failedAt: null,
          error: null,
        },
        setWhere: requeue
          ? sql`(${t.queuedAt} is not null or ${needsOne})`
          : sql`(${t.queuedAt} is null and ${needsOne})`,
      })
      .returning({ cutId: t.cutId, attempt: t.attempt });
    if (claimed.length === 0) return [];

    const cuts = await this.db
      .select({
        cutId: clipperCuts.id,
        bucket: clipperCuts.videoBucket,
        key: clipperCuts.videoKey,
        game: clipperClips.game,
      })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .where(
        inArray(
          clipperCuts.id,
          claimed.map((row) => row.cutId),
        ),
      );
    const byId = new Map(cuts.map((cut) => [cut.cutId, cut]));
    return claimed.flatMap(({ cutId, attempt }) => {
      const cut = byId.get(cutId);
      return cut
        ? [
            {
              cutId,
              attempt,
              video: { bucket: cut.bucket, key: cut.key },
              game: cut.game,
            },
          ]
        : [];
    });
  }

  /**
   * Saves a transcription, if it's the latest one queued, and queues the cut's embedding in the
   * same transaction. Null when a newer transcription has been queued since.
   */
  async saveTranscript(
    cutId: string,
    attempt: number,
    transcript: SavedTranscript,
  ): Promise<EmbeddingClaim | null> {
    return await this.db.transaction(async (tx) => {
      const row = await lockTranscript(tx, cutId);
      if (row?.attempt !== attempt) return null;
      await tx
        .update(clipperCutTranscripts)
        .set({
          queuedAt: null,
          failedAt: null,
          error: null,
          version: TRANSCRIPT_VERSION,
          model: transcript.model,
          language: transcript.language,
          text: transcript.text,
          segments: transcript.segments,
          words: transcript.words,
          transcribedAt: new Date(),
        })
        .where(eq(clipperCutTranscripts.cutId, cutId));
      return await claimEmbedding(tx, cutId);
    });
  }

  /**
   * Records that the latest transcription failed for good. `latest` is false when it isn't the
   * latest. A cut transcribed before keeps that transcript, and its embedding is queued again
   * with its text as it is now: a rename while it was being transcribed queued none, so its
   * vector may have the old title.
   */
  async failTranscript(
    cutId: string,
    attempt: number,
    error: string,
  ): Promise<{ latest: boolean; embedding: EmbeddingClaim | null }> {
    return await this.db.transaction(async (tx) => {
      const row = await lockTranscript(tx, cutId);
      if (row?.attempt !== attempt) return { latest: false, embedding: null };
      await tx
        .update(clipperCutTranscripts)
        .set({ queuedAt: null, failedAt: new Date(), error })
        .where(eq(clipperCutTranscripts.cutId, cutId));
      return {
        latest: true,
        embedding: row.text === null ? null : await claimEmbedding(tx, cutId),
      };
    });
  }

  /**
   * Queues a cut's embedding with its text as it is now, e.g. after a rename. Null when it has no
   * transcript yet, or is being transcribed (which queues an embedding once it's saved).
   */
  async claimEmbedding(cutId: string): Promise<EmbeddingClaim | null> {
    if (!isUuid(cutId)) return null;
    return await this.db.transaction(async (tx) => {
      const row = await lockTranscript(tx, cutId);
      if (!row || row.text === null || row.queuedAt !== null) return null;
      return await claimEmbedding(tx, cutId);
    });
  }

  /**
   * Saves a cut's vector, if it's from the latest embedding queued, replacing the one it had from
   * the same model. False when a newer embedding has been queued since.
   */
  async saveEmbedding(
    cutId: string,
    attempt: number,
    inputHash: string,
    embedding: SavedEmbedding,
  ): Promise<boolean> {
    return await this.db.transaction(async (tx) => {
      const row = await lockTranscript(tx, cutId);
      if (row?.embedAttempt !== attempt) return false;
      await tx
        .insert(clipperCutEmbeddings)
        .values({
          cutId,
          model: embedding.model,
          inputHash,
          embedding: embedding.vector,
          tokens: embedding.tokens,
          truncated: embedding.truncated,
        })
        .onConflictDoUpdate({
          target: [clipperCutEmbeddings.cutId, clipperCutEmbeddings.model],
          set: {
            inputHash,
            embedding: sql`excluded.embedding`,
            tokens: embedding.tokens,
            truncated: embedding.truncated,
            createdAt: sql`now()`,
          },
        });
      await tx
        .update(clipperCutTranscripts)
        .set({
          embedQueuedAt: null,
          embedQueuedHash: null,
          embedFailedAt: null,
          embedError: null,
        })
        .where(eq(clipperCutTranscripts.cutId, cutId));
      return true;
    });
  }

  /** Records that the latest embedding failed for good. False when it isn't the latest. */
  async failEmbedding(
    cutId: string,
    attempt: number,
    error: string,
  ): Promise<boolean> {
    const updated = await this.db
      .update(clipperCutTranscripts)
      .set({
        embedQueuedAt: null,
        embedQueuedHash: null,
        embedFailedAt: new Date(),
        embedError: error,
      })
      .where(
        and(
          eq(clipperCutTranscripts.cutId, cutId),
          eq(clipperCutTranscripts.embedAttempt, attempt),
        ),
      )
      .returning({ cutId: clipperCutTranscripts.cutId });
    return updated.length > 0;
  }

  /** A cut's transcript, line by line, once it's transcribed; null before. */
  async transcript(cutId: string): Promise<{
    language: string | null;
    segments: ClipperTranscriptSpan[];
  } | null> {
    if (!isUuid(cutId)) return null;
    const [row] = await this.db
      .select({
        text: clipperCutTranscripts.text,
        language: clipperCutTranscripts.language,
        segments: clipperCutTranscripts.segments,
      })
      .from(clipperCutTranscripts)
      .where(eq(clipperCutTranscripts.cutId, cutId));
    if (!row || row.text === null) return null;
    return { language: row.language, segments: row.segments ?? [] };
  }

  /** What `indexStatus` needs for each of these cuts, with vectors from `model`. */
  async indexStates(
    cutIds: string[],
    model: string,
  ): Promise<Map<string, IndexState>> {
    const ids = cutIds.filter(isUuid);
    const states = new Map<string, IndexState>(
      ids.map((id) => [id, { transcript: null, embedded: false }]),
    );
    if (ids.length === 0) return states;
    const rows = await this.db
      .select({
        cutId: clipperCutTranscripts.cutId,
        queuedAt: clipperCutTranscripts.queuedAt,
        failedAt: clipperCutTranscripts.failedAt,
        text: clipperCutTranscripts.text,
        embedQueuedAt: clipperCutTranscripts.embedQueuedAt,
        embedFailedAt: clipperCutTranscripts.embedFailedAt,
        embedded: sql<boolean>`${clipperCutEmbeddings.cutId} is not null`,
      })
      .from(clipperCutTranscripts)
      .leftJoin(
        clipperCutEmbeddings,
        and(
          eq(clipperCutEmbeddings.cutId, clipperCutTranscripts.cutId),
          eq(clipperCutEmbeddings.model, model),
        ),
      )
      .where(inArray(clipperCutTranscripts.cutId, ids));
    for (const { cutId, embedded, ...transcript } of rows) {
      states.set(cutId, { transcript, embedded });
    }
    return states;
  }

  /**
   * Every current cut, or one user's, with what's stored for it and its text's hash now, for
   * `index-cuts` to work out which need transcribing or embedding. Cuts of users with indexing off
   * are left out.
   */
  async backlog({
    userId,
    model,
  }: {
    userId?: string;
    model: string;
  }): Promise<BacklogCut[]> {
    const where: SQL | undefined = and(
      isNull(clipperCuts.supersededAt),
      userId !== undefined ? eq(clipperClips.userId, userId) : undefined,
      // No settings row has the default, which is on.
      sql`coalesce(${clipperSettings.indexing}, true)`,
    );
    const rows = await this.db
      .select({
        cutId: clipperCuts.id,
        title: clipperCuts.title,
        game: clipperClips.game,
        reasoning: clipperSegments.reasoning,
        transcript: clipperCutTranscripts,
        embeddedHash: clipperCutEmbeddings.inputHash,
      })
      .from(clipperCuts)
      .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
      .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
      .leftJoin(
        clipperSettings,
        eq(clipperSettings.userId, clipperClips.userId),
      )
      .leftJoin(
        clipperCutTranscripts,
        eq(clipperCutTranscripts.cutId, clipperCuts.id),
      )
      .leftJoin(
        clipperCutEmbeddings,
        and(
          eq(clipperCutEmbeddings.cutId, clipperCuts.id),
          eq(clipperCutEmbeddings.model, model),
        ),
      )
      .where(where)
      // Oldest first, so a limited run starts where the backlog does.
      .orderBy(clipperCuts.id);
    return rows.map(
      ({ cutId, title, game, reasoning, transcript, embeddedHash }) => ({
        cutId,
        transcript: transcript && {
          queuedAt: transcript.queuedAt,
          failedAt: transcript.failedAt,
          version: transcript.version,
          text: transcript.text,
          embedQueuedAt: transcript.embedQueuedAt,
          embedQueuedHash: transcript.embedQueuedHash,
          embedFailedAt: transcript.embedFailedAt,
        },
        embeddedHash,
        currentHash:
          transcript?.text != null
            ? hashDocument(
                indexDocument({
                  game,
                  title,
                  reasoning,
                  transcript: transcript.text,
                }),
              )
            : null,
      }),
    );
  }
}

async function lockTranscript(tx: Tx, cutId: string) {
  if (!isUuid(cutId)) return undefined;
  const [row] = await tx
    .select()
    .from(clipperCutTranscripts)
    .where(eq(clipperCutTranscripts.cutId, cutId))
    .for('no key update');
  return row;
}

/** Queues the cut's embedding with its text as it is now; its transcript row is already locked. */
async function claimEmbedding(
  tx: Tx,
  cutId: string,
): Promise<EmbeddingClaim | null> {
  const [parts] = await tx
    .select({
      title: clipperCuts.title,
      game: clipperClips.game,
      reasoning: clipperSegments.reasoning,
      transcript: clipperCutTranscripts.text,
    })
    .from(clipperCuts)
    .innerJoin(clipperClips, eq(clipperCuts.clipId, clipperClips.id))
    .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
    .innerJoin(
      clipperCutTranscripts,
      eq(clipperCutTranscripts.cutId, clipperCuts.id),
    )
    .where(eq(clipperCuts.id, cutId));
  if (!parts || parts.transcript === null) return null;
  const document = indexDocument({ ...parts, transcript: parts.transcript });
  const inputHash = hashDocument(document);
  const [claimed] = await tx
    .update(clipperCutTranscripts)
    .set({
      embedAttempt: sql`${clipperCutTranscripts.embedAttempt} + 1`,
      embedQueuedAt: new Date(),
      embedQueuedHash: inputHash,
      embedFailedAt: null,
      embedError: null,
    })
    .where(eq(clipperCutTranscripts.cutId, cutId))
    .returning({ attempt: clipperCutTranscripts.embedAttempt });
  if (!claimed) return null;
  return { cutId, attempt: claimed.attempt, document, inputHash };
}
