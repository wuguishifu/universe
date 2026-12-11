import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { UnrecoverableError } from 'bullmq';

import { S3Service } from '@libs/nest-s3';
import { FlowClient, jobStep, pipeEnd, type UniverseQueue } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient } from '@platform/ffmpeg-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_PRIORITY,
  CLIPPER_QUEUE_CONFIG,
  createProxyS3Key,
  createRawS3Key,
  type PipelineStage,
  type RunOptionsInput,
  runOptionsSchema,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import type { ClipRow } from '../../store/db';
import { PipelineStore } from '../../store/pipeline.store';
import { SettingsStore } from '../../store/settings.store';
import { PROMPT_VERSION } from '../analysis/prompt';
import { isClipOriginal } from '../common/original';

import { pipelineCutRequest } from './pipeline-cut';
import { proxyRequest } from './pipeline-requests';

/**
 * What the pipeline analyzes with. Changing these (or PROMPT_VERSION) starts a new 'auto' run, so
 * runs stay comparable.
 */
export const PIPELINE_OPTIONS: RunOptionsInput = {};

/** How long moments found wait for their original before the clip's time through ends failed. */
export const AWAITING_ORIGINAL_MAX_MS = 7 * 24 * 60 * 60 * 1000;

/** How long a clip is 'cutting' before its cut is queued again, in case queueing it failed. */
export const CUTTING_REQUEUE_MS = 60 * 60 * 1000;

export type Processed = {
  status: 'processing';
  clipJobId: string;
  runId: string;
  stage: PipelineStage;
  queued: boolean;
};

export type ProcessResult =
  | { status: 'processing'; processed: Processed }
  /**
   * Its original is uploaded and matches, but its owner has AI clips off: nothing's saved, and
   * the original stays to cut by hand.
   */
  | { status: 'ai_disabled' }
  | { status: 'not_uploaded' }
  | { status: 'not_original' }
  | { status: 'edited' }
  | { status: 'too_long'; message: string };

/**
 * Sends recordings through the pipeline, when their owner has AI clips on, as two flows per clip
 * whose jobs run in turn. Analysis:
 *
 *   1. ffmpeg: proxy        the original → the proxy Gemini sees
 *   2. analyze (clipper)    Gemini; saves the moments it found
 *   3. analyzed (clipper)   always runs: ends the clip's time through if nothing was found (or it
 *                           failed); otherwise queues the cut, or waits for the original
 *
 * Then, once there are moments and the original is uploaded (whichever comes last queues it), cut:
 *
 *   1. ffmpeg: cut          the moments out of the original
 *   2. finalize (clipper)   saves the cuts to the clip; always runs
 */
@Injectable()
export class PipelineService {
  private readonly logger = new Logger(PipelineService.name);

  constructor(
    private readonly pipelineStore: PipelineStore,
    private readonly settings: SettingsStore,
    private readonly s3: S3Service,
    private readonly flows: FlowClient,
    private readonly ffmpeg: FfmpegClient,
    private readonly trackingService: TrackingService,
    private readonly environmentService: EnvironmentService,
    @Inject(CLIPPER_QUEUE_CONFIG.finalize.queueName)
    private readonly finalizeQueue: UniverseQueue<
      typeof CLIPPER_QUEUE_CONFIG,
      'finalize'
    >,
  ) {}

  async process(clip: ClipRow): Promise<ProcessResult> {
    // Its cut by hand deletes the original, which the pipeline reads, and the pipeline's new cuts
    // would join the one its owner chose.
    if (clip.editClipJobId !== null) return { status: 'edited' };
    const bucket = this.environmentService.environment.clipperS3Bucket;
    const raw = { bucket, key: createRawS3Key(clip.id) };
    const proxy = { bucket, key: createProxyS3Key(clip.id) };
    const head = await this.s3.headObject(raw);
    if (!head) return { status: 'not_uploaded' };
    if (!isClipOriginal(clip, head)) return { status: 'not_original' };
    // After the checks above, so 'sent' still means the service holds a good original, which the
    // desktop may delete its copy of. AI clips need uploads on too: the switch is greyed out without.
    const { uploads, aiClips } = await this.settings.get(clip.userId);
    if (!uploads || !aiClips) {
      return { status: 'ai_disabled' };
    }
    // Checked before anything's saved.
    let proxyJob: ReturnType<typeof proxyRequest>;
    try {
      proxyJob = proxyRequest({ raw, proxy, durationSec: clip.durationSec });
    } catch (error) {
      return {
        status: 'too_long',
        message: error instanceof Error ? error.message : String(error),
      };
    }

    const options = runOptionsSchema.parse(PIPELINE_OPTIONS);
    const added = await this.pipelineStore.add({
      clip,
      raw: { ...raw, sizeBytes: head.sizeBytes },
      proxy,
      options,
      promptVersion: PROMPT_VERSION,
    });
    if (added.runCreated) {
      this.trackingService.trackEvent({
        name: 'clipper_run-created',
        properties: {
          runId: added.runId,
          source: 'auto',
          model: options.model,
          media: options.media,
        },
        extra: { options, promptVersion: PROMPT_VERSION, label: 'pipeline' },
      });
    }

    const { clipJobId, runId } = added;
    if (added.queue) {
      // Every job's ID is the clip job's, so adding the flow again (a retried request) is a no-op;
      // the ffmpeg jobs share a queue, so they get their own.
      await this.flows.addPipe({
        idempotencyKey: clipJobId,
        steps: [
          // Create the clip proxy for analysis
          this.ffmpeg.step(proxyJob, {
            jobId: `${clipJobId}-proxy`,
            onFailure: 'run-parent',
          }),
          // Analyze with Gemini
          jobStep(
            CLIPPER_QUEUE_CONFIG,
            'analyze',
            { clipJobId, runId, pipeline: true, cutLater: true },
            {
              ...CLIPPER_JOB_OPTIONS.analyze,
              priority: CLIPPER_PRIORITY.auto,
              onFailure: 'run-parent',
            },
          ),
          // Cut what it found, once the original is here, or end the clip's time through
          pipeEnd(
            CLIPPER_QUEUE_CONFIG,
            'analyzed',
            { clipJobId },
            CLIPPER_JOB_OPTIONS.analyzed,
          ),
        ],
      });
      this.logger.log(
        `Clip ${clip.id} (${clip.game ?? 'unknown game'}): clip job ${clipJobId} in run ${runId}`,
      );
    }
    // If it can't be queued, the request fails; the desktop's retry queues it again, and failing
    // that, `requeueStuckCuts` does.
    if (added.cut) await this.queueCut(clipJobId);
    return {
      status: 'processing',
      processed: {
        status: 'processing',
        clipJobId,
        runId,
        stage: added.stage,
        queued: added.queue,
      },
    };
  }

  /**
   * Queues the cut of a clip job's saved moments out of its original, then finalize. Adding it
   * again (a retry) is a no-op while its jobs are in Redis, so a finalize that failed for good (it
   * stays in Redis a week) is retried instead: its cut's result is kept on it.
   *
   * @throws UnrecoverableError if the clip job has no saved moments, or (from
   * `pipelineCutRequest`) its clip has no uploaded original.
   */
  async queueCut(clipJobId: string): Promise<void> {
    const saved = await this.pipelineStore.saved(clipJobId);
    if (!saved || saved.segments.length === 0) {
      throw new UnrecoverableError(
        `Clip job ${clipJobId} has no moments to cut`,
      );
    }
    const finalize = await this.finalizeQueue.getJob(clipJobId);
    if (finalize && (await finalize.isFailed())) {
      await finalize.retry();
      this.logger.log(`Clip job ${clipJobId}: retrying its failed finalize`);
      return;
    }
    const request = pipelineCutRequest(saved.clip, saved.runId, saved.segments);
    await this.flows.addPipe({
      idempotencyKey: clipJobId,
      steps: [
        // Trim the clip according to Gemini's output
        this.ffmpeg.step(request, {
          jobId: `${clipJobId}-cut`,
          onFailure: 'run-parent',
        }),
        // Save the cuts, and end the clip's time through the pipeline
        pipeEnd(
          CLIPPER_QUEUE_CONFIG,
          'finalize',
          { clipJobId },
          CLIPPER_JOB_OPTIONS.finalize,
        ),
      ],
    });
    this.logger.log(
      `Clip job ${clipJobId}: cutting ${saved.segments.length} moment(s)`,
    );
  }

  /**
   * Ends, failed, the clips whose moments have waited too long for their originals (the upload was
   * turned off, or the file deleted). Safe on every replica at once: `finish` checks each is still
   * waiting under its lock.
   */
  @Interval(60 * 60 * 1000)
  async expireAwaitingOriginal(): Promise<void> {
    try {
      const clipJobIds = await this.pipelineStore.atStageSince(
        'awaiting_original',
        new Date(Date.now() - AWAITING_ORIGINAL_MAX_MS),
      );
      let ended = 0;
      for (const clipJobId of clipJobIds) {
        // Only if it's still waiting: its original may have arrived since it was listed.
        const { stage } = await this.pipelineStore.finish(
          clipJobId,
          {
            kind: 'failed',
            error: "Its original wasn't uploaded within 7 days",
          },
          'awaiting_original',
        );
        if (stage === 'failed') ended++;
      }
      if (ended > 0) {
        this.logger.warn(
          `Ended ${ended} clip(s) whose originals never arrived`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Couldn't end clips waiting for their originals: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Queues again the cuts of clips that have been 'cutting' a long while: one whose cut couldn't
   * be queued (Redis was down) and whose `process` wasn't retried would otherwise stay there. A cut
   * that's queued or running is left as it is, since adding its flow again is a no-op.
   */
  @Interval(CUTTING_REQUEUE_MS)
  async requeueStuckCuts(): Promise<void> {
    let clipJobIds: string[];
    try {
      clipJobIds = await this.pipelineStore.atStageSince(
        'cutting',
        new Date(Date.now() - CUTTING_REQUEUE_MS),
      );
    } catch (error) {
      this.logger.error(
        `Couldn't list clips stuck cutting: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    for (const clipJobId of clipJobIds) {
      try {
        await this.queueCut(clipJobId);
      } catch (error) {
        if (error instanceof UnrecoverableError) {
          // Nothing to cut, or nothing to cut it from: it never will be.
          await this.pipelineStore
            .finish(
              clipJobId,
              { kind: 'failed', error: `Couldn't cut: ${error.message}` },
              'cutting',
            )
            .catch((finishError: unknown) =>
              this.logger.error(
                `Couldn't end clip job ${clipJobId}, which can't be cut: ${finishError instanceof Error ? finishError.message : String(finishError)}`,
              ),
            );
          continue;
        }
        this.logger.error(
          `Couldn't queue clip job ${clipJobId}'s cut again: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
