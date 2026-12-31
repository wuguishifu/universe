import { Injectable, Logger } from '@nestjs/common';

import { InjectS3, S3Service } from '@libs/nest-s3';
import { FlowClient, jobStep, pipeEnd } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient } from '@platform/ffmpeg-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_PRIORITY,
  CLIPPER_QUEUE_CONFIG,
  type CreateEdit,
  type CutVisibility,
  createCutEmbedS3Key,
  createCutS3Key,
  createCutThumbnailS3Key,
  createDesktopProxyS3Key,
  createProxyS3Key,
  createProxyUploadS3Key,
  PROXY_SPEC_VERSION,
  createRawS3Key,
  createRawThumbnailS3Key,
  type Detect,
  type Edit,
  type Original,
  type OriginalDetail,
  type OriginalGames,
  ORIGINALS_PAGE_SIZE,
  type OriginalsPage,
  type OriginalUrl,
  runOptionsSchema,
} from '@projects/clipper-contracts';

import { EnvironmentService, PUBLIC_S3_STORE } from '../../config/environment';
import { type ClipRow, formatRecordedAt } from '../../store/db';
import {
  type OriginalRow,
  OriginalsStore,
  type StartedDetect,
} from '../../store/originals.store';
import { PROMPT_VERSION } from '../analysis/prompt';
import { reportRunFinished } from '../analysis/run-finished';
import { MediaSigner } from '../common/media-signer.service';
import { messageOf } from '../common/message-of';
import { cutRequest, proxyRequest } from '../pipeline/pipeline-requests';
import { PIPELINE_OPTIONS } from '../pipeline/pipeline.service';

import {
  decideDetect,
  detectStateOf,
  editStateOf,
  originalFilename,
  originalStatus,
} from './originals';

/** An original's URL lasts this long: long enough to play it all through an edit. */
const ORIGINAL_URL_TTL_SEC = 6 * 60 * 60;

export type EditResult =
  | { kind: 'ok'; original: OriginalDetail }
  | { kind: 'not_found' }
  | { kind: 'refused'; message: string }
  | { kind: 'out_of_range'; message: string };

export type DetectResult =
  | { kind: 'ok'; original: OriginalDetail }
  | { kind: 'not_found' }
  | { kind: 'refused'; message: string };

/**
 * The originals users uploaded, and cutting one by hand: one flow per attempt, whose jobs run in
 * turn.
 *
 *   1. ffmpeg: cut          the original → the cut, its embed and its thumbnail, unpadded
 *   2. finalizeEdit         checks they're in S3, saves the cut, then deletes the original
 *
 * The original goes only once its cut is saved, so a failed cut leaves it to try again.
 *
 * Before cutting, its owner can ask where its moments are (auto detect): the pipeline's analysis,
 * without the cut, as one flow per detect.
 *
 *   1. ffmpeg: proxy        the original → the proxy Gemini sees
 *   2. analyze              Gemini; saves the moments as the detect's segments
 *   3. finalizeDetect       ends the detect failed if analyze didn't end it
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
            detecting: `Original ${clipId} is being auto detected; cut it once that's done`,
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
   * Starts the user's auto detect of an original (see OriginalsStore.startDetect), and queues it.
   * It's analyzed with the pipeline's options, whether or not the user has AI clips on.
   */
  async detect(userId: string, clipId: string): Promise<DetectResult> {
    const row = await this.store.find(userId, clipId);
    if (!row) return { kind: 'not_found' };
    const bucket = this.environmentService.environment.clipperS3Bucket;
    // Its recorder's proxy, if that's the one it has; otherwise where the ffmpeg step makes one.
    // One made to an older spec is replaced by the ffmpeg step's, which the clip then records.
    // So is one that's gone: the ffmpeg step mustn't write to the recorder's key.
    const desktop =
      row.clip.proxySource === 'desktop' &&
      row.clip.proxyVersion === PROXY_SPEC_VERSION &&
      row.clip.proxyBucket !== null &&
      row.clip.proxyKey !== null &&
      (await this.s3.headObject({
        bucket: row.clip.proxyBucket,
        key: row.clip.proxyKey,
      })) !== null;
    const proxy =
      desktop && row.clip.proxyBucket !== null && row.clip.proxyKey !== null
        ? { bucket: row.clip.proxyBucket, key: row.clip.proxyKey }
        : { bucket, key: createProxyS3Key(clipId) };
    const proxySource = desktop ? 'desktop' : 'ffmpeg';
    // As the pipeline does: one too long to proxy can't be analyzed, and would only fail, so it's
    // refused before anything's saved. Only its length matters here, so the proxy stands in for its
    // original.
    let tooLong: string | null = null;
    try {
      proxyRequest({ raw: proxy, proxy, durationSec: row.clip.durationSec });
    } catch (error) {
      tooLong = messageOf(error);
    }
    const started = await this.store.startDetect(userId, clipId, {
      options: runOptionsSchema.parse(PIPELINE_OPTIONS),
      promptVersion: PROMPT_VERSION,
      proxy,
      proxySource,
      tooLong: tooLong !== null,
    });
    if (!started) return { kind: 'not_found' };
    switch (started.kind) {
      case 'refuse':
        return {
          kind: 'refused',
          message: {
            deleted: `Original ${clipId} has been deleted`,
            processing: `Original ${clipId} is still in the pipeline`,
            processed: `Original ${clipId} has already been looked at for clips`,
            cutting: `Original ${clipId} is being cut`,
            too_long: `Original ${clipId} is too long to auto detect: ${tooLong}`,
            already_cut: `Original ${clipId} has already been cut`,
          }[started.reason],
        };
      case 'existing':
        // A retried request: its flow may not have been added. Adding it again is a no-op. If
        // that fails, the first add may still have worked and be running, so it's left be.
        if (started.queued) {
          await this.queueDetect(started, row.clip, proxy, { retry: true });
        }
        break;
      case 'start':
        await this.queueDetect(started, started.clip, proxy);
        this.trackingService.trackEvent({
          name: 'clipper_detect-started',
          properties: { clipJobId: started.clipJobId, runId: started.runId },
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
      { bucket, key: createProxyUploadS3Key(clip.id) },
      { bucket, key: createDesktopProxyS3Key(clip.id) },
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
   * Adds an auto detect's flow. If it can't be added, the detect fails, so it doesn't look like
   * it's looking forever; asking again starts another. Not when retrying: its first add may have
   * worked.
   */
  private async queueDetect(
    { clipJobId, runId }: Extract<StartedDetect, { clipJobId: string }>,
    clip: ClipRow,
    proxy: { bucket: string; key: string },
    { retry = false }: { retry?: boolean } = {},
  ): Promise<void> {
    try {
      if (!clip.rawBucket || !clip.rawKey) {
        throw new Error(`Clip ${clip.id} has no original`);
      }
      const proxyJob = proxyRequest({
        raw: { bucket: clip.rawBucket, key: clip.rawKey },
        proxy,
        durationSec: clip.durationSec,
      });
      // The clip's recorder's proxy, or the one the pipeline made, is used again if it's still
      // there: its proxy is only deleted with its original.
      const reuse = await this.hasProxy(clip, proxy);
      const analyze = jobStep(
        CLIPPER_QUEUE_CONFIG,
        'analyze',
        {
          clipJobId,
          runId,
          detect: true,
          proxyUploaded: reuse ? true : undefined,
        },
        {
          ...CLIPPER_JOB_OPTIONS.analyze,
          // Its owner is waiting in the editor.
          priority: CLIPPER_PRIORITY.auto,
          onFailure: 'run-parent',
        },
      );
      const finalize = pipeEnd(
        CLIPPER_QUEUE_CONFIG,
        'finalizeDetect',
        { clipJobId },
        CLIPPER_JOB_OPTIONS.finalizeDetect,
      );
      // Every job's ID is the clip job's, so a retried request adds nothing twice; the proxy's
      // ffmpeg job gets its own.
      if (reuse) {
        await this.flows.addPipe({
          idempotencyKey: clipJobId,
          steps: [analyze, finalize],
        });
      } else {
        await this.flows.addPipe({
          idempotencyKey: clipJobId,
          steps: [
            this.ffmpeg.step(proxyJob, {
              jobId: `${clipJobId}-proxy`,
              onFailure: 'run-parent',
            }),
            analyze,
            finalize,
          ],
        });
      }
      this.logger.log(
        `Clip ${clip.id}: auto detecting, clip job ${clipJobId} in run ${runId}${reuse ? ', from its proxy' : ''}`,
      );
    } catch (error) {
      if (retry) throw error;
      const { run } = await this.store.failDetect(
        clipJobId,
        `Couldn't queue auto detect: ${messageOf(error)}`,
      );
      if (run) reportRunFinished(this.logger, this.trackingService, run);
      throw error;
    }
  }

  /**
   * Whether the clip's proxy from its recorder or its pipeline is at `proxy`, to analyze again.
   * One made to an older spec version is made again.
   */
  private async hasProxy(
    clip: ClipRow,
    proxy: { bucket: string; key: string },
  ): Promise<boolean> {
    if (clip.proxySource === null) return false;
    if (
      clip.proxySource === 'desktop' &&
      clip.proxyVersion !== PROXY_SPEC_VERSION
    ) {
      return false;
    }
    return (await this.s3.headObject(proxy)) !== null;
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
    const { clip, edit, detect, aiCuts } = row;
    const detectState = detect && detectStateOf(detect.job.state);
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
      status: originalStatus(clip, editState, detectState),
      detectState,
      canAutoDetect:
        decideDetect(clip, editState, detectState).kind === 'start',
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
      detect: row.detect && toDetect(row.detect),
      aiCuts: row.aiCuts.map(({ cut, segment }) => ({
        cutId: cut.id,
        title: cut.title,
        startSec: segment.startSec,
        endSec: segment.endSec,
        kept: cut.keptAt !== null,
      })),
    };
  }
}

function toDetect({
  job,
  segments,
}: NonNullable<OriginalRow['detect']>): Detect {
  const state = detectStateOf(job.state);
  return {
    state,
    error: state === 'failed' ? (job.error ?? 'Auto detect failed') : null,
    notFoundReason:
      state === 'done' && job.outcome === 'not_found'
        ? job.notFoundReason
        : null,
    suggestions:
      state === 'done'
        ? segments.map((segment) => ({
            startSec: segment.startSec,
            endSec: segment.endSec,
            title: segment.title,
            category: segment.category,
            confidence: segment.confidence,
            reasoning: segment.reasoning,
          }))
        : [],
  };
}
