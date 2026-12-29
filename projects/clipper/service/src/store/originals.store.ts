import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  type ClipJobState,
  type CreateEdit,
  type CutVisibility,
  EDIT_LENGTH_SLACK_SEC,
  type EditOptions,
  editOptionsSchema,
  MIN_EDIT_SEC,
  type OriginalGames,
  type RunOptions,
} from '@projects/clipper-contracts';
import {
  clipperClipJobAttempts,
  clipperClipJobs,
  clipperClips,
  clipperCuts,
  clipperRuns,
  clipperSegments,
} from '@projects/clipper-db-schema';

import {
  decideDetect,
  decideEdit,
  type DetectDecision,
  detectStateOf,
  type EditDecision,
  editStateOf,
  fitEdit,
  originalStatus,
} from '../modules/originals/originals';

import {
  type ClipJobRow,
  type ClipRow,
  type CutRow,
  isUuid,
  type SegmentRow,
  type Tx,
} from './db';
import { type CutFile, defaultVisibility, insertCuts } from './pipeline.store';
import {
  lockClipJob,
  moveClipJob,
  runSummary,
  type RunSummary,
} from './shared';

/** An original's cut by hand: its clip job, the segment it cuts, and the cut once it's made. */
export type EditRow = {
  job: ClipJobRow;
  segment: SegmentRow;
  options: EditOptions;
  cutId: string | null;
};

/** An original's latest auto detect: its clip job, and what it found, in order. */
export type DetectRow = {
  job: ClipJobRow;
  segments: SegmentRow[];
};

/**
 * An original with its cut by hand, its latest auto detect and the pipeline's cuts, in
 * order.
 */
export type OriginalRow = {
  clip: ClipRow;
  edit: EditRow | null;
  detect: DetectRow | null;
  aiCuts: { cut: CutRow; segment: SegmentRow }[];
};

/** What asking to auto detect an original did. */
export type StartedDetect =
  | { kind: 'start'; clipJobId: string; runId: string; clip: ClipRow }
  /** Looking or done; `queued` while its flow may still need adding. */
  | { kind: 'existing'; clipJobId: string; runId: string; queued: boolean }
  | Exclude<DetectDecision, { kind: 'start' } | { kind: 'existing' }>;

/** What starting a cut by hand did. */
export type StartedEdit =
  | {
      kind: 'start';
      clipJobId: string;
      runId: string;
      attempt: number;
      clip: ClipRow;
      segment: { startSec: number; endSec: number };
    }
  | Exclude<EditDecision, { kind: 'start' }>
  | { kind: 'out_of_range' };

/** An edit as its finalize job reads it. */
export type EditJob = {
  clip: ClipRow;
  job: ClipJobRow;
  /** The latest attempt; a job for an earlier one is stale. */
  attempt: number;
};

/**
 * Originals, the recordings users uploaded, and cutting one by hand: each edit is a clip job in an
 * 'edit' run of its own, with one segment (the cut). Its clip job stays queued until the cut is
 * saved, so the stuck clip job sweeper (which fails jobs left processing) never takes one waiting
 * on a busy ffmpeg worker for lost. Each time it's queued is an attempt, whose number is in its
 * jobs' IDs, so a retry isn't mistaken for the failed jobs still in Redis.
 */
@Injectable()
export class OriginalsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** A page (from 1) of the user's originals still uploaded, newest recording first. */
  async page(
    userId: string,
    { page, pageSize, game }: { page: number; pageSize: number; game?: string },
  ): Promise<{ total: number; originals: OriginalRow[] }> {
    const where = and(
      listed(userId),
      game !== undefined ? eq(clipperClips.game, game) : undefined,
    );
    const [counted] = await this.db
      .select({ n: count() })
      .from(clipperClips)
      .where(where);
    const clips = await this.db
      .select()
      .from(clipperClips)
      .where(where)
      .orderBy(
        sql`${clipperClips.recordedAt} desc nulls last`,
        desc(clipperClips.createdAt),
        desc(clipperClips.id),
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return { total: counted?.n ?? 0, originals: await this.hydrate(clips) };
  }

  async games(userId: string): Promise<OriginalGames> {
    const games = await this.db
      .select({ game: sql<string>`${clipperClips.game}`, count: count() })
      .from(clipperClips)
      .where(and(listed(userId), isNotNull(clipperClips.game)))
      .groupBy(clipperClips.game)
      .orderBy(asc(clipperClips.game));
    return { games };
  }

  /** The user's original, deleted or not; null for one that isn't theirs or was never uploaded. */
  async find(userId: string, clipId: string): Promise<OriginalRow | null> {
    if (!isUuid(clipId)) return null;
    const clips = await this.db
      .select()
      .from(clipperClips)
      .where(
        and(
          eq(clipperClips.id, clipId),
          eq(clipperClips.userId, userId),
          or(
            isNotNull(clipperClips.rawKey),
            isNotNull(clipperClips.rawDeletedAt),
          ),
        ),
      );
    const [original] = await this.hydrate(clips);
    return original ?? null;
  }

  /**
   * Starts the user's cut by hand of an original, or starts it again after it failed (with this
   * cut, which may be another): one attempt more, queued. Finds the one being cut rather than
   * starting another. Null for a clip that isn't theirs.
   */
  async startEdit(
    userId: string,
    clipId: string,
    edit: CreateEdit,
  ): Promise<StartedEdit | null> {
    if (!isUuid(clipId)) return null;
    return await this.db.transaction(
      async (tx): Promise<StartedEdit | null> => {
        const [peek] = await tx
          .select({
            userId: clipperClips.userId,
            editClipJobId: clipperClips.editClipJobId,
          })
          .from(clipperClips)
          .where(eq(clipperClips.id, clipId));
        if (!peek || peek.userId !== userId) return null;
        // Locked in the stores' order: run, clip job, then clip.
        const locked = peek.editClipJobId
          ? await lockClipJob(tx, peek.editClipJobId)
          : null;
        const [clip] = await tx
          .select()
          .from(clipperClips)
          .where(eq(clipperClips.id, clipId))
          .for('no key update');
        if (!clip) return null;
        if (clip.editClipJobId !== peek.editClipJobId) {
          // Another request started one between the two reads; it's the one being cut.
          return { kind: 'existing' };
        }

        const decision = decideEdit(
          clip,
          locked ? editStateOf(locked.job.state) : null,
          await detectStateIn(tx, clip),
        );
        if (decision.kind !== 'start') return decision;
        const segment = fitEdit(
          edit,
          clip.durationSec,
          MIN_EDIT_SEC - EDIT_LENGTH_SLACK_SEC,
        );
        if (!segment) return { kind: 'out_of_range' };

        const options: EditOptions = { visibility: edit.visibility };
        const cut = {
          ...segment,
          title: edit.title,
          category: edit.category,
        };
        let job: { clipJobId: string; runId: string };
        if (locked) {
          await tx
            .update(clipperRuns)
            .set({ options })
            .where(eq(clipperRuns.id, locked.run.id));
          await tx
            .update(clipperSegments)
            .set(cut)
            .where(
              and(
                eq(clipperSegments.clipJobId, locked.job.id),
                eq(clipperSegments.index, 0),
              ),
            );
          await moveClipJob(tx, locked.run, locked.job, 'queued', {
            error: null,
            startedAt: new Date(),
            finishedAt: null,
          });
          job = { clipJobId: locked.job.id, runId: locked.run.id };
        } else {
          job = await createEdit(tx, clip, options, cut);
        }

        const [last] = await tx
          .select({ attempt: max(clipperClipJobAttempts.attempt) })
          .from(clipperClipJobAttempts)
          .where(eq(clipperClipJobAttempts.clipJobId, job.clipJobId));
        const attempt = (last?.attempt ?? 0) + 1;
        await tx
          .insert(clipperClipJobAttempts)
          .values({ clipJobId: job.clipJobId, attempt });
        return { kind: 'start', ...job, attempt, clip, segment };
      },
    );
  }

  /** An edit's clip job, its clip and its latest attempt, for its finalize job. */
  async editJob(clipJobId: string): Promise<EditJob | null> {
    if (!isUuid(clipJobId)) return null;
    const [row] = await this.db
      .select({ job: clipperClipJobs, clip: clipperClips })
      .from(clipperClipJobs)
      .innerJoin(clipperClips, eq(clipperClipJobs.clipId, clipperClips.id))
      .where(eq(clipperClipJobs.id, clipJobId));
    if (!row) return null;
    return { ...row, attempt: await latestAttempt(this.db, clipJobId) };
  }

  /**
   * Saves an edit's cut and ends it done, if `attempt` is still its latest and it's being cut.
   * Returns the cut's ID and whether this saved it (it didn't if the edit was done already, by a
   * finalize job running twice), or null for a stale attempt.
   */
  async finishEdit(
    clipJobId: string,
    attempt: number,
    file: CutFile,
  ): Promise<{ cutId: string; created: boolean } | null> {
    return await this.db.transaction(async (tx) => {
      const locked = isUuid(clipJobId) && (await lockClipJob(tx, clipJobId));
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { run, job } = locked;
      if (attempt !== (await latestAttempt(tx, job.id))) return null;
      if (job.state === 'done') {
        const cutId = await editCutId(tx, job.id);
        return cutId ? { cutId, created: false } : null;
      }
      if (job.state !== 'queued') return null;
      const [clip] = await tx
        .select()
        .from(clipperClips)
        .where(eq(clipperClips.id, job.clipId))
        .for('no key update');
      if (!clip) throw new Error(`Clip ${job.clipId} vanished`);

      const options = editOptionsSchema.safeParse(run.options);
      const created = await insertCuts(tx, clip, job.id, run.id, [file], {
        visibility: options.success ? options.data.visibility : undefined,
      });
      const now = new Date();
      await moveClipJob(tx, run, job, 'done', {
        outcome: 'found',
        error: null,
        finishedAt: now,
      });
      await endAttempt(tx, job.id, attempt, { finishedAt: now });
      const cutId = await editCutId(tx, job.id);
      if (!cutId) throw new Error(`Clip job ${job.id}'s cut wasn't saved`);
      return { cutId, created: created.length > 0 };
    });
  }

  /** Ends an edit failed, if `attempt` is still its latest and it's being cut. */
  async failEdit(
    clipJobId: string,
    attempt: number,
    error: string,
  ): Promise<boolean> {
    return await this.db.transaction(async (tx) => {
      const locked = isUuid(clipJobId) && (await lockClipJob(tx, clipJobId));
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { run, job } = locked;
      if (attempt !== (await latestAttempt(tx, job.id))) return false;
      if (job.state !== 'queued') return false;
      const now = new Date();
      await moveClipJob(tx, run, job, 'failed', { error, finishedAt: now });
      await endAttempt(tx, job.id, attempt, { error, finishedAt: now });
      return true;
    });
  }

  /**
   * Starts the user's auto detect of an original, or starts it again after it failed: a new
   * 'detect' run of its own with these options, whose one clip job analyze takes, set as the
   * clip's detect. Finds the one looking or done rather than starting another. `tooLong` refuses
   * one that would start (see decideDetect). Null for a clip that isn't theirs.
   */
  async startDetect(
    userId: string,
    clipId: string,
    run: {
      options: RunOptions;
      promptVersion: number;
      proxy: { bucket: string; key: string };
      /** Who made (or makes) the proxy at `proxy`. */
      proxySource: 'desktop' | 'ffmpeg';
      tooLong: boolean;
    },
  ): Promise<StartedDetect | null> {
    if (!isUuid(clipId)) return null;
    return await this.db.transaction(
      async (tx): Promise<StartedDetect | null> => {
        const [peek] = await tx
          .select({
            userId: clipperClips.userId,
            editClipJobId: clipperClips.editClipJobId,
          })
          .from(clipperClips)
          .where(eq(clipperClips.id, clipId));
        if (!peek || peek.userId !== userId) return null;
        // Locked in the stores' order: run, clip job, then clip. The edit's, so no cut starts
        // meanwhile; a cut starting waits for this, then sees the detect.
        const locked = peek.editClipJobId
          ? await lockClipJob(tx, peek.editClipJobId)
          : null;
        const [clip] = await tx
          .select()
          .from(clipperClips)
          .where(eq(clipperClips.id, clipId))
          .for('no key update');
        if (!clip) return null;
        if (clip.editClipJobId !== peek.editClipJobId) {
          return { kind: 'refuse', reason: 'cutting' };
        }
        const detect = await detectJobIn(tx, clip);
        const decision = decideDetect(
          clip,
          locked ? editStateOf(locked.job.state) : null,
          detect ? detectStateOf(detect.state) : null,
          run.tooLong,
        );
        if (decision.kind === 'refuse') return decision;
        if (decision.kind === 'existing' && detect) {
          return {
            kind: 'existing',
            clipJobId: detect.id,
            runId: detect.runId,
            queued: detect.state === 'queued',
          };
        }

        const [created] = await tx
          .insert(clipperRuns)
          .values({
            label: 'detect',
            source: 'detect',
            options: run.options,
            promptVersion: run.promptVersion,
          })
          .returning();
        if (!created) throw new Error('Inserting a run returned nothing');
        const [job] = await tx
          .insert(clipperClipJobs)
          .values({ runId: created.id, clipId: clip.id })
          .returning();
        if (!job) throw new Error('Inserting a clip job returned nothing');
        const [updated] = await tx
          .update(clipperClips)
          .set({
            detectClipJobId: job.id,
            // Where analyze reads the proxy from, once the flow's ffmpeg job has made it.
            proxyBucket: run.proxy.bucket,
            proxyKey: run.proxy.key,
            proxySource: run.proxySource,
          })
          .where(eq(clipperClips.id, clip.id))
          .returning();
        if (!updated) throw new Error(`Clip ${clip.id} vanished`);
        return {
          kind: 'start',
          clipJobId: job.id,
          runId: created.id,
          clip: updated,
        };
      },
    );
  }

  /**
   * Ends an auto detect failed, if analyze didn't end it: its proxy failed, analyze gave up before
   * it started, or its flow couldn't be added. Returns the state it ends in, and its run's summary if
   * this ended the run.
   */
  async failDetect(
    clipJobId: string,
    error: string,
  ): Promise<{ state: ClipJobState; run: RunSummary | null }> {
    return await this.db.transaction(async (tx) => {
      const locked = isUuid(clipJobId) && (await lockClipJob(tx, clipJobId));
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { run, job } = locked;
      if (job.state !== 'queued' && job.state !== 'processing') {
        return { state: job.state, run: null };
      }
      const now = new Date();
      // Analyze's attempt, if it started one, ends with it.
      if (job.state === 'processing') {
        const attempt = await latestAttempt(tx, job.id);
        if (attempt > 0) {
          await endAttempt(tx, job.id, attempt, { error, finishedAt: now });
        }
      }
      const { runFinished } = await moveClipJob(tx, run, job, 'failed', {
        error,
        finishedAt: now,
      });
      return {
        state: 'failed',
        run: runFinished ? await runSummary(tx, run.id) : null,
      };
    });
  }

  /**
   * Claims the user's original for deleting without a cut: under the locks startEdit takes, checks
   * that neither the pipeline nor a cut has it, and sets `raw_deleted_at`, so no cut can start on
   * it while its files go. Its locations stay until markDeleted, so asking again finishes one that
   * was claimed but not finished; `first` says whether this claimed it. `done` for one already
   * deleted, and null for a clip that isn't theirs or was never uploaded.
   */
  async claimDelete(
    userId: string,
    clipId: string,
  ): Promise<
    | { kind: 'claimed'; clip: ClipRow; cut: boolean; first: boolean }
    | { kind: 'done' }
    | 'busy'
    | null
  > {
    if (!isUuid(clipId)) return null;
    return await this.db.transaction(async (tx) => {
      const [peek] = await tx
        .select({
          userId: clipperClips.userId,
          editClipJobId: clipperClips.editClipJobId,
        })
        .from(clipperClips)
        .where(eq(clipperClips.id, clipId));
      if (!peek || peek.userId !== userId) return null;
      // Locked in the stores' order: run, clip job, then clip.
      const locked = peek.editClipJobId
        ? await lockClipJob(tx, peek.editClipJobId)
        : null;
      const [clip] = await tx
        .select()
        .from(clipperClips)
        .where(eq(clipperClips.id, clipId))
        .for('no key update');
      if (!clip || (clip.rawKey === null && clip.rawDeletedAt === null)) {
        return null;
      }
      if (clip.rawKey === null) return { kind: 'done' };
      // An edit started between the two reads is being cut.
      if (clip.editClipJobId !== peek.editClipJobId) return 'busy';
      const status = originalStatus(
        clip,
        locked ? editStateOf(locked.job.state) : null,
        await detectStateIn(tx, clip),
      );
      // A claim that didn't finish is 'deleted', and is finished again.
      if (
        status === 'processing' ||
        status === 'cutting' ||
        status === 'detecting'
      ) {
        return 'busy';
      }
      const [claimed] = await tx
        .update(clipperClips)
        .set({
          rawDeletedAt: sql`coalesce(${clipperClips.rawDeletedAt}, now())`,
        })
        .where(eq(clipperClips.id, clipId))
        .returning();
      if (!claimed) return null;
      return {
        kind: 'claimed',
        clip: claimed,
        cut: locked?.job.state === 'done',
        first: clip.rawDeletedAt === null,
      };
    });
  }

  /**
   * Gives back a claim whose files couldn't all be deleted, so the original is listed again and
   * can be deleted again, rather than looking deleted with its files left in S3.
   */
  async unclaimDelete(clipId: string): Promise<void> {
    await this.db
      .update(clipperClips)
      .set({ rawDeletedAt: null })
      .where(and(eq(clipperClips.id, clipId), isNotNull(clipperClips.rawKey)));
  }

  /** Records that the clip's original, proxy and thumbnail are deleted. */
  async markDeleted(clipId: string): Promise<void> {
    await this.db
      .update(clipperClips)
      .set({
        rawDeletedAt: sql`coalesce(${clipperClips.rawDeletedAt}, now())`,
        rawBucket: null,
        rawKey: null,
        rawSizeBytes: null,
        proxyBucket: null,
        proxyKey: null,
        proxySource: null,
        proxyDurationSec: null,
        thumbnailBucket: null,
        thumbnailKey: null,
      })
      .where(eq(clipperClips.id, clipId));
  }

  /**
   * Records the frame of the original the recorder uploaded, unless the original has been deleted
   * since: says whether it did.
   */
  async recordThumbnail(
    clipId: string,
    thumbnail: { bucket: string; key: string },
  ): Promise<boolean> {
    const recorded = await this.db
      .update(clipperClips)
      .set({ thumbnailBucket: thumbnail.bucket, thumbnailKey: thumbnail.key })
      .where(
        and(eq(clipperClips.id, clipId), isNull(clipperClips.rawDeletedAt)),
      )
      .returning({ id: clipperClips.id });
    return recorded.length > 0;
  }

  /** What the user's new cuts start as, from their settings. */
  async defaultVisibility(userId: string): Promise<CutVisibility> {
    return await defaultVisibility(this.db, userId);
  }

  /** The originals without a thumbnail, for `thumbnail-originals`. */
  async withoutThumbnails(): Promise<ClipRow[]> {
    return await this.db
      .select()
      .from(clipperClips)
      .where(
        and(
          isNotNull(clipperClips.rawKey),
          isNull(clipperClips.rawDeletedAt),
          isNull(clipperClips.thumbnailKey),
        ),
      )
      .orderBy(asc(clipperClips.createdAt));
  }

  private async hydrate(clips: ClipRow[]): Promise<OriginalRow[]> {
    const editIds = clips.flatMap((clip) =>
      clip.editClipJobId ? [clip.editClipJobId] : [],
    );
    const pipelineIds = clips.flatMap((clip) =>
      clip.pipelineClipJobId ? [clip.pipelineClipJobId] : [],
    );
    const detectIds = clips.flatMap((clip) =>
      clip.detectClipJobId ? [clip.detectClipJobId] : [],
    );

    const edits = new Map<string, EditRow>();
    if (editIds.length > 0) {
      const rows = await this.db
        .select({
          job: clipperClipJobs,
          segment: clipperSegments,
          options: clipperRuns.options,
          cutId: clipperCuts.id,
        })
        .from(clipperClipJobs)
        .innerJoin(clipperRuns, eq(clipperClipJobs.runId, clipperRuns.id))
        .innerJoin(
          clipperSegments,
          and(
            eq(clipperSegments.clipJobId, clipperClipJobs.id),
            eq(clipperSegments.index, 0),
          ),
        )
        .leftJoin(clipperCuts, eq(clipperCuts.segmentId, clipperSegments.id))
        .where(inArray(clipperClipJobs.id, editIds));
      for (const { job, segment, options, cutId } of rows) {
        const parsed = editOptionsSchema.safeParse(options);
        edits.set(job.id, {
          job,
          segment,
          options: parsed.success ? parsed.data : { visibility: 'private' },
          cutId,
        });
      }
    }

    const detects = new Map<string, DetectRow>();
    if (detectIds.length > 0) {
      const jobs = await this.db
        .select()
        .from(clipperClipJobs)
        .where(inArray(clipperClipJobs.id, detectIds));
      for (const job of jobs) detects.set(job.id, { job, segments: [] });
      const segments = await this.db
        .select()
        .from(clipperSegments)
        .where(inArray(clipperSegments.clipJobId, detectIds))
        .orderBy(asc(clipperSegments.index));
      for (const segment of segments) {
        detects.get(segment.clipJobId)?.segments.push(segment);
      }
    }

    const aiCuts = new Map<string, OriginalRow['aiCuts']>();
    if (pipelineIds.length > 0) {
      const rows = await this.db
        .select({ cut: clipperCuts, segment: clipperSegments })
        .from(clipperCuts)
        .innerJoin(
          clipperSegments,
          eq(clipperCuts.segmentId, clipperSegments.id),
        )
        .where(inArray(clipperSegments.clipJobId, pipelineIds))
        .orderBy(asc(clipperSegments.index));
      for (const row of rows) {
        const list = aiCuts.get(row.cut.clipId) ?? [];
        list.push(row);
        aiCuts.set(row.cut.clipId, list);
      }
    }

    return clips.map((clip) => ({
      clip,
      edit: (clip.editClipJobId && edits.get(clip.editClipJobId)) || null,
      detect:
        (clip.detectClipJobId && detects.get(clip.detectClipJobId)) || null,
      aiCuts: aiCuts.get(clip.id) ?? [],
    }));
  }
}

/** Originals the list shows: uploaded, and not deleted. */
function listed(userId: string): SQL | undefined {
  return and(
    eq(clipperClips.userId, userId),
    isNotNull(clipperClips.rawKey),
    isNull(clipperClips.rawDeletedAt),
  );
}

/** An 'edit' run of its own, its clip job and its one segment, set as the clip's edit. */
async function createEdit(
  tx: Tx,
  clip: ClipRow,
  options: EditOptions,
  cut: Pick<SegmentRow, 'startSec' | 'endSec' | 'title' | 'category'>,
): Promise<{ clipJobId: string; runId: string }> {
  const [run] = await tx
    .insert(clipperRuns)
    .values({ label: 'edit', source: 'edit', options, promptVersion: 0 })
    .returning();
  if (!run) throw new Error('Inserting a run returned nothing');
  const [job] = await tx
    .insert(clipperClipJobs)
    .values({ runId: run.id, clipId: clip.id, startedAt: new Date() })
    .returning();
  if (!job) throw new Error('Inserting a clip job returned nothing');
  await tx.insert(clipperSegments).values({
    clipJobId: job.id,
    index: 0,
    ...cut,
    // Its owner chose it.
    confidence: 1,
    reasoning: '',
  });
  await tx
    .update(clipperClips)
    .set({ editClipJobId: job.id })
    .where(eq(clipperClips.id, clip.id));
  return { clipJobId: job.id, runId: run.id };
}

/** The clip's latest auto detect's clip job, if it has one. */
async function detectJobIn(tx: Tx, clip: ClipRow): Promise<ClipJobRow | null> {
  if (!clip.detectClipJobId) return null;
  const [job] = await tx
    .select()
    .from(clipperClipJobs)
    .where(eq(clipperClipJobs.id, clip.detectClipJobId));
  return job ?? null;
}

async function detectStateIn(tx: Tx, clip: ClipRow) {
  const job = await detectJobIn(tx, clip);
  return job ? detectStateOf(job.state) : null;
}

async function latestAttempt(db: UniverseDb | Tx, clipJobId: string) {
  const [last] = await db
    .select({ attempt: max(clipperClipJobAttempts.attempt) })
    .from(clipperClipJobAttempts)
    .where(eq(clipperClipJobAttempts.clipJobId, clipJobId));
  return last?.attempt ?? 0;
}

async function endAttempt(
  tx: Tx,
  clipJobId: string,
  attempt: number,
  patch: { finishedAt: Date; error?: string },
): Promise<void> {
  await tx
    .update(clipperClipJobAttempts)
    .set(patch)
    .where(
      and(
        eq(clipperClipJobAttempts.clipJobId, clipJobId),
        eq(clipperClipJobAttempts.attempt, attempt),
      ),
    );
}

async function editCutId(tx: Tx, clipJobId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: clipperCuts.id })
    .from(clipperCuts)
    .innerJoin(clipperSegments, eq(clipperCuts.segmentId, clipperSegments.id))
    .where(eq(clipperSegments.clipJobId, clipJobId));
  return row?.id ?? null;
}
