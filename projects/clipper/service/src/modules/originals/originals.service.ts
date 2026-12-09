import { Injectable, Logger } from '@nestjs/common';

import { InjectS3, S3Service } from '@libs/nest-s3';
import { FlowClient, pipeEnd } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient } from '@platform/ffmpeg-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_QUEUE_CONFIG,
  type CreateEdit,
  type CutVisibility,
  createCutEmbedS3Key,
  createCutS3Key,
  createCutThumbnailS3Key,
  createProxyS3Key,
  createRawS3Key,
  createRawThumbnailS3Key,
  type Edit,
  type Original,
  type OriginalDetail,
  type OriginalGames,
  ORIGINALS_PAGE_SIZE,
  type OriginalsPage,
  type OriginalUrl,
} from '@projects/clipper-contracts';

import { EnvironmentService, PUBLIC_S3_STORE } from '../../config/environment';
import { type ClipRow, formatRecordedAt } from '../../store/db';
import { type OriginalRow, OriginalsStore } from '../../store/originals.store';
import { MediaSigner } from '../common/media-signer.service';
import { messageOf } from '../indexing/indexing.service';
import { cutRequest } from '../pipeline/pipeline-requests';

import { editStateOf, originalFilename, originalStatus } from './originals';

/** An original's URL lasts this long: long enough to play it all through an edit. */
const ORIGINAL_URL_TTL_SEC = 6 * 60 * 60;

export type EditResult =
  | { kind: 'ok'; original: OriginalDetail }
  | { kind: 'not_found' }
  | { kind: 'refused'; message: string }
  | { kind: 'out_of_range'; message: string };

/**
 * The originals users uploaded, and cutting one by hand: one flow per attempt, whose jobs run in
 * turn.
 *
 *   1. ffmpeg: cut          the original → the cut, its embed and its thumbnail, unpadded
 *   2. finalizeEdit         checks they're in S3, saves the cut, then deletes the original
 *
 * The original goes only once its cut is saved, so a failed cut leaves it to try again.
 */
@Injectable()
export class OriginalsService {
  private readonly logger = new Logger(OriginalsService.name);

  constructor(
    private readonly store: OriginalsStore,
    private readonly signer: MediaSigner,
    private readonly s3: S3Service,
    @InjectS3(PUBLIC_S3_STORE) private readonly publicS3: S3Service,
    private readonly flows: FlowClient,
    private readonly ffmpeg: FfmpegClient,
    private readonly trackingService: TrackingService,
    private readonly environmentService: EnvironmentService,
  ) {}

  async page(
    userId: string,
    query: { page: number; game?: string },
  ): Promise<OriginalsPage> {
    const { total, originals } = await this.store.page(userId, {
      ...query,
      pageSize: ORIGINALS_PAGE_SIZE,
    });
    const now = Date.now();
    return {
      total,
      pageCount: Math.ceil(total / ORIGINALS_PAGE_SIZE),
      originals: await Promise.all(
        originals.map((row) => this.toOriginal(row, now)),
      ),
    };
  }

  async games(userId: string): Promise<OriginalGames> {
    return await this.store.games(userId);
  }

  async get(userId: string, clipId: string): Promise<OriginalDetail | null> {
    const row = await this.store.find(userId, clipId);
    if (!row) return null;
    return await this.toDetail(row, await this.store.defaultVisibility(userId));
  }

  /** A URL to play the original from, or with `download`, to save it under its game and time. */
  async url(
    userId: string,
    clipId: string,
    download: boolean,
  ): Promise<OriginalUrl | 'not_found' | 'deleted'> {
    const row = await this.store.find(userId, clipId);
    if (!row) return 'not_found';
    const { clip } = row;
    if (clip.rawDeletedAt !== null || !clip.rawBucket || !clip.rawKey) {
      return 'deleted';
    }
    const url = await this.publicS3.getSignedUrl(
      { bucket: clip.rawBucket, key: clip.rawKey },
      {
        expiresInSeconds: ORIGINAL_URL_TTL_SEC,
        inline: !download,
        filename: originalFilename(
          clip.game,
          formatRecordedAt(clip.recordedAt) ?? null,
        ),
      },
    );
    return { url, expiresInSec: ORIGINAL_URL_TTL_SEC };
  }

  /** Starts the user's cut by hand of an original (see OriginalsStore.startEdit), and queues it. */
  async edit(
    userId: string,
    clipId: string,
    edit: CreateEdit,
  ): Promise<EditResult> {
    const started = await this.store.startEdit(userId, clipId, edit);
    if (!started) return { kind: 'not_found' };
    switch (started.kind) {
      case 'refuse':
        return {
          kind: 'refused',
          message: {
            deleted: `Original ${clipId} has been deleted`,
            processing: `Original ${clipId} is still in the pipeline; cut it once it's done`,
            already_cut: `Original ${clipId} has already been cut`,
          }[started.reason],
        };
      case 'out_of_range':
        return {
          kind: 'out_of_range',
          message: `The cut has to be within original ${clipId}, and at least a second long`,
        };
      case 'existing':
        break;
      case 'start':
        await this.queue(started);
        this.trackingService.trackEvent({
          name: 'clipper_edit-started',
          properties: {
            clipJobId: started.clipJobId,
            attempt: started.attempt,
            durationSec: started.segment.endSec - started.segment.startSec,
          },
        });
        break;
    }
    const original = await this.get(userId, clipId);
    if (!original) return { kind: 'not_found' };
    return { kind: 'ok', original };
  }

  /**
   * Deletes the user's original, its proxy and its thumbnail without cutting it. Refused while
   * it's still in the pipeline or being cut, which both read it. It's claimed first (see
   * OriginalsStore.claimDelete), so no cut starts on it while its files go.
   */
  async delete(
    userId: string,
    clipId: string,
  ): Promise<'deleted' | 'not_found' | 'busy'> {
    const claimed = await this.store.claimDelete(userId, clipId);
    if (!claimed) return 'not_found';
    if (claimed === 'busy') return 'busy';
    if (claimed.kind === 'done') return 'deleted';
    try {
      await this.deleteOriginal(claimed.clip);
    } catch (error) {
      // Listed again, to be deleted again, rather than looking deleted with files left behind.
      await this.store.unclaimDelete(clipId);
      throw error;
    }
    if (claimed.first) {
      this.trackingService.trackEvent({
        name: 'clipper_original-deleted',
        properties: { clipId, cut: claimed.cut },
      });
    }
    return 'deleted';
  }

  /**
   * Deletes a clip's original, proxy and thumbnail from S3, then records it. The files go first,
   * so a failure leaves the clip saying they're there, to try again; what's already gone is fine.
   */
  async deleteOriginal(clip: ClipRow): Promise<void> {
    const bucket = this.environmentService.environment.clipperS3Bucket;
    const objects = [
      { bucket, key: createRawS3Key(clip.id) },
      { bucket, key: createProxyS3Key(clip.id) },
      { bucket, key: createRawThumbnailS3Key(clip.id) },
      { bucket: clip.rawBucket, key: clip.rawKey },
      { bucket: clip.proxyBucket, key: clip.proxyKey },
      { bucket: clip.thumbnailBucket, key: clip.thumbnailKey },
    ];
    const keysByBucket = new Map<string, Set<string>>();
    for (const object of objects) {
      if (!object.bucket || !object.key) continue;
      const keys = keysByBucket.get(object.bucket) ?? new Set();
      keysByBucket.set(object.bucket, keys.add(object.key));
    }
    for (const [name, keys] of keysByBucket) {
      await this.s3.deleteObjects({ bucket: name, keys: [...keys] });
    }
    await this.store.markDeleted(clip.id);
    this.logger.log(`Clip ${clip.id}: deleted its original`);
  }

  /**
   * Adds an attempt's flow. If it can't be added, the attempt fails, so the edit doesn't look
   * like it's being cut forever.
   */
  private async queue({
    clipJobId,
    runId,
    attempt,
    clip,
    segment,
  }: Extract<
    Awaited<ReturnType<OriginalsStore['startEdit']>>,
    { kind: 'start' }
  >): Promise<void> {
    try {
      if (!clip.rawBucket || !clip.rawKey) {
        throw new Error(`Clip ${clip.id} has no original`);
      }
      const raw = { bucket: clip.rawBucket, key: clip.rawKey };
      const request = cutRequest({
        raw,
        durationSec: clip.durationSec,
        segments: [segment],
        padSec: 0,
        output: (index) => ({
          video: {
            bucket: raw.bucket,
            key: createCutS3Key(clip.id, runId, index),
          },
          embed: {
            bucket: raw.bucket,
            key: createCutEmbedS3Key(clip.id, runId, index),
          },
          thumbnail: {
            bucket: raw.bucket,
            key: createCutThumbnailS3Key(clip.id, runId, index),
          },
        }),
      });
      // Every job's ID is the attempt's, so a retried request adds nothing twice. The cut's ffmpeg
      // job gets its own, in the ffmpeg worker's queue.
      await this.flows.addPipe({
        idempotencyKey: `${clipJobId}-edit-${attempt}`,
        steps: [
          this.ffmpeg.step(request, {
            jobId: `${clipJobId}-cut-${attempt}`,
            onFailure: 'run-parent',
          }),
          pipeEnd(
            CLIPPER_QUEUE_CONFIG,
            'finalizeEdit',
            { clipJobId, attempt },
            CLIPPER_JOB_OPTIONS.finalizeEdit,
          ),
        ],
      });
      this.logger.log(
        `Clip ${clip.id}: cutting it by hand, clip job ${clipJobId} attempt ${attempt}`,
      );
    } catch (error) {
      await this.store.failEdit(
        clipJobId,
        attempt,
        `Couldn't queue the cut: ${messageOf(error)}`,
      );
      throw error;
    }
  }

  private async toOriginal(row: OriginalRow, now: number): Promise<Original> {
    const { clip, edit, aiCuts } = row;
    const [firstAiCut] = aiCuts;
    const thumbnail =
      clip.thumbnailBucket && clip.thumbnailKey
        ? { bucket: clip.thumbnailBucket, key: clip.thumbnailKey }
        : firstAiCut && {
            bucket: firstAiCut.cut.thumbnailBucket,
            key: firstAiCut.cut.thumbnailKey,
          };
    const editState = edit && editStateOf(edit.job.state);
    return {
      clipId: clip.id,
      game: clip.game,
      recordedAt: formatRecordedAt(clip.recordedAt) ?? null,
      durationSec: clip.durationSec,
      sizeBytes: clip.rawSizeBytes ?? clip.sizeBytes,
      thumbnailUrl: thumbnail ? await this.signer.sign(thumbnail, now) : null,
      aiCutCount: aiCuts.length,
      status: originalStatus(clip, editState),
      edit:
        edit && editState
          ? ({
              state: editState,
              error: editState === 'failed' ? edit.job.error : null,
              cutId: edit.cutId,
              startSec: edit.segment.startSec,
              endSec: edit.segment.endSec,
              title: edit.segment.title,
              category: edit.segment.category,
              visibility: edit.options.visibility,
            } satisfies Edit)
          : null,
    };
  }

  private async toDetail(
    row: OriginalRow,
    defaultVisibility: CutVisibility,
  ): Promise<OriginalDetail> {
    return {
      ...(await this.toOriginal(row, Date.now())),
      defaultVisibility,
      aiCuts: row.aiCuts.map(({ cut, segment }) => ({
        cutId: cut.id,
        title: cut.title,
        startSec: segment.startSec,
        endSec: segment.endSec,
      })),
    };
  }
}
