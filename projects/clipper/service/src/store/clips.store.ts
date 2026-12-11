import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  ClipJobState,
  ClipStatus,
  CreateClip,
  Cut,
} from '@projects/clipper-contracts';
import {
  clipperClipJobs,
  clipperClips,
  clipperCuts,
  clipperSegments,
} from '@projects/clipper-db-schema';

import {
  clipOriginalStatus,
  detectStateOf,
  editStateOf,
  originalStatus,
} from '../modules/originals/originals';

import {
  type ClipRow,
  type CutRow,
  formatRecordedAt,
  isUuid,
  type SegmentRow,
} from './db';

/** A clip's original, where it is once uploaded. */
export type S3Object = { bucket: string; key: string; sizeBytes: number };

/** Clips, their originals' uploads, and their status as their owners see it. */
@Injectable()
export class ClipsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  async find(clipId: string): Promise<ClipRow | null> {
    if (!isUuid(clipId)) return null;
    const [clip] = await this.db
      .select()
      .from(clipperClips)
      .where(eq(clipperClips.id, clipId));
    return clip ?? null;
  }

  /**
   * The owner's clip with this original (the same checksum and size), or a new one. Uploading the
   * same file again finds it, so a retried request doesn't make another; the latest request knows
   * best about the rest (where the original is now, its name).
   */
  async findOrCreate(
    userId: string,
    clip: CreateClip,
  ): Promise<{ clipId: string; created: boolean }> {
    const fields = {
      durationSec: clip.durationSec,
      originalPath: clip.originalPath,
      game: clip.game ?? null,
      recordedAt: clip.recordedAt ?? null,
    };
    const [row] = await this.db
      .insert(clipperClips)
      .values({
        userId,
        checksumCrc64nvme: clip.checksumCrc64nvme,
        sizeBytes: clip.sizeBytes,
        ...fields,
      })
      .onConflictDoUpdate({
        target: [
          clipperClips.userId,
          clipperClips.checksumCrc64nvme,
          clipperClips.sizeBytes,
        ],
        set: fields,
      })
      // xmax is 0 on a row this statement inserted, and set on one it updated.
      .returning({
        clipId: clipperClips.id,
        created: sql<boolean>`(xmax = 0)`,
      });
    if (!row) throw new Error('Inserting a clip returned nothing');
    return row;
  }

  /**
   * Records the multipart upload clipper-service started for a clip's original, unless one already
   * is (two requests at once): returns the one to use, so the loser aborts its own.
   */
  async startUpload(clipId: string, uploadId: string): Promise<string> {
    const [started] = await this.db
      .update(clipperClips)
      .set({ uploadId, uploadStartedAt: new Date() })
      .where(and(eq(clipperClips.id, clipId), isNull(clipperClips.uploadId)))
      .returning({ uploadId: clipperClips.uploadId });
    if (started?.uploadId) return started.uploadId;
    const clip = await this.find(clipId);
    if (!clip?.uploadId) throw new Error(`Clip ${clipId} has no upload`);
    return clip.uploadId;
  }

  /**
   * Ends a clip's multipart upload, if it's still this one: completed (with where the original now
   * is), or aborted.
   */
  async endUpload(
    clipId: string,
    uploadId: string,
    raw?: S3Object,
  ): Promise<void> {
    await this.db
      .update(clipperClips)
      .set({
        uploadId: null,
        uploadStartedAt: null,
        ...(raw && {
          rawBucket: raw.bucket,
          rawKey: raw.key,
          rawSizeBytes: raw.sizeBytes,
          // An original deleted after its cut by hand and uploaded again is back, to cut again.
          rawDeletedAt: null,
          editClipJobId: sql`case when ${clipperClips.rawDeletedAt} is null then ${clipperClips.editClipJobId} end`,
        }),
      })
      .where(
        and(eq(clipperClips.id, clipId), eq(clipperClips.uploadId, uploadId)),
      );
  }

  /**
   * Saves which spec version the recorder is making the clip's proxy to, as it signs its upload,
   * unless the clip has a proxy, or the pipeline's ffmpeg step makes it one (its proxy has the
   * same key). Whether it may upload one.
   */
  async signProxy(clipId: string, version: number): Promise<boolean> {
    const signed = await this.db
      .update(clipperClips)
      .set({ proxyVersion: version })
      .where(
        and(
          eq(clipperClips.id, clipId),
          isNull(clipperClips.proxySource),
          isNull(clipperClips.pipelineClipJobId),
        ),
      )
      .returning({ id: clipperClips.id });
    return signed.length > 0;
  }

  /**
   * Saves the original's length as ffprobe read it, unless it's been saved. Whether this saved it,
   * so it's reported once.
   */
  async saveOriginalDuration(
    clipId: string,
    durationSec: number,
  ): Promise<boolean> {
    const saved = await this.db
      .update(clipperClips)
      .set({ originalDurationSec: durationSec })
      .where(
        and(
          eq(clipperClips.id, clipId),
          isNull(clipperClips.originalDurationSec),
        ),
      )
      .returning({ id: clipperClips.id });
    return saved.length > 0;
  }

  /**
   * Trusts the recorder's proxy that passed its checks, unless the pipeline's ffmpeg step makes
   * the clip's proxy instead, or another check trusted it first. Whether this trusted it.
   */
  async acceptProxy(
    clipId: string,
    proxy: { bucket: string; key: string; durationSec: number },
  ): Promise<boolean> {
    const accepted = await this.db
      .update(clipperClips)
      .set({
        proxyBucket: proxy.bucket,
        proxyKey: proxy.key,
        proxySource: 'desktop',
        proxyDurationSec: proxy.durationSec,
      })
      .where(and(eq(clipperClips.id, clipId), isNull(clipperClips.proxySource)))
      .returning({ id: clipperClips.id });
    return accepted.length > 0;
  }

  /** Forgets a recorder's proxy that failed its checks (never the pipeline's own). */
  async dropProxy(clipId: string): Promise<void> {
    await this.db
      .update(clipperClips)
      .set({ proxySource: null, proxyDurationSec: null })
      .where(
        and(
          eq(clipperClips.id, clipId),
          eq(clipperClips.proxySource, 'desktop'),
        ),
      );
  }

  /** The user's latest clips, newest first, as they see them. */
  async recent(userId: string, limit: number): Promise<ClipStatus[]> {
    const clips = await this.db
      .select()
      .from(clipperClips)
      .where(eq(clipperClips.userId, userId))
      .orderBy(desc(clipperClips.createdAt), desc(clipperClips.id))
      .limit(limit);
    return await this.statuses(clips);
  }

  /** Clips as their owners see them, each with its pipeline's cuts. */
  async statuses(clips: ClipRow[]): Promise<ClipStatus[]> {
    const jobIds = clips.flatMap((clip) =>
      clip.pipelineClipJobId ? [clip.pipelineClipJobId] : [],
    );
    // Edits' and auto detects' clip jobs, whose states say whether the original can be cut.
    const editIds = clips.flatMap((clip) => [
      ...(clip.editClipJobId ? [clip.editClipJobId] : []),
      ...(clip.detectClipJobId ? [clip.detectClipJobId] : []),
    ]);
    const editStates = new Map<string, ClipJobState>();
    if (editIds.length > 0) {
      const edits = await this.db
        .select({ id: clipperClipJobs.id, state: clipperClipJobs.state })
        .from(clipperClipJobs)
        .where(inArray(clipperClipJobs.id, editIds));
      for (const edit of edits) editStates.set(edit.id, edit.state);
    }
    const runIds = new Map<string, string>();
    const cuts = new Map<string, Cut[]>();
    if (jobIds.length > 0) {
      const jobs = await this.db
        .select({ id: clipperClipJobs.id, runId: clipperClipJobs.runId })
        .from(clipperClipJobs)
        .where(inArray(clipperClipJobs.id, jobIds));
      for (const job of jobs) runIds.set(job.id, job.runId);

      const rows = await this.db
        .select({ cut: clipperCuts, segment: clipperSegments })
        .from(clipperCuts)
        .innerJoin(
          clipperSegments,
          eq(clipperCuts.segmentId, clipperSegments.id),
        )
        .where(inArray(clipperSegments.clipJobId, jobIds))
        .orderBy(asc(clipperSegments.index));
      for (const { cut, segment } of rows) {
        const list = cuts.get(segment.clipJobId) ?? [];
        list.push(toListedCut(cut, segment));
        cuts.set(segment.clipJobId, list);
      }
    }

    return clips.map((clip) => {
      const jobId = clip.pipelineClipJobId;
      const runId = jobId && runIds.get(jobId);
      const editState =
        clip.editClipJobId && editStates.get(clip.editClipJobId);
      const detectState =
        clip.detectClipJobId && editStates.get(clip.detectClipJobId);
      return {
        clipId: clip.id,
        ...(clip.checksumCrc64nvme !== null && {
          checksumCrc64nvme: clip.checksumCrc64nvme,
        }),
        durationSec: clip.durationSec,
        ...(clip.game !== null && { game: clip.game }),
        ...(clip.recordedAt !== null && {
          recordedAt: formatRecordedAt(clip.recordedAt),
        }),
        ...((clip.rawKey !== null || clip.rawDeletedAt !== null) && {
          original: clipOriginalStatus(
            originalStatus(
              clip,
              editState ? editStateOf(editState) : null,
              detectState ? detectStateOf(detectState) : null,
            ),
          ),
        }),
        ...(jobId &&
          runId &&
          clip.pipelineStage && {
            pipeline: {
              stage: clip.pipelineStage,
              clipJobId: jobId,
              runId,
              ...(clip.pipelineError !== null && { error: clip.pipelineError }),
              ...(clip.pipelineFailedStage !== null && {
                failedAt: clip.pipelineFailedStage,
              }),
              cuts: cuts.get(jobId) ?? [],
              updatedAt: (
                clip.pipelineUpdatedAt ?? clip.createdAt
              ).toISOString(),
            },
          }),
      };
    });
  }
}

/** A cut as its owner's clip lists it. */
function toListedCut(cut: CutRow, segment: SegmentRow): Cut {
  return {
    cutId: cut.id,
    index: segment.index,
    startSec: segment.startSec,
    endSec: segment.endSec,
    title: cut.title,
    category: segment.category,
    confidence: segment.confidence,
    bucket: cut.videoBucket,
    key: cut.videoKey,
    sizeBytes: cut.sizeBytes,
    ...(cut.durationSec !== null && { durationSec: cut.durationSec }),
    ...(cut.width !== null && { width: cut.width }),
    ...(cut.height !== null && { height: cut.height }),
  };
}
