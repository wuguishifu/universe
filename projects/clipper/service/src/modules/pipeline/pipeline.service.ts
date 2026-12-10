import { Injectable, Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { FlowClient, jobStep, pipeEnd } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient } from '@platform/ffmpeg-client-nest';
import { ffmpegRequestOrSkipSchema } from '@platform/ffmpeg-contracts';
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

import { proxyRequest } from './pipeline-requests';

/**
 * What the pipeline analyzes with. Changing these (or PROMPT_VERSION) starts a new 'auto' run, so
 * runs stay comparable.
 */
export const PIPELINE_OPTIONS: RunOptionsInput = {};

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
 * Sends recordings through the pipeline, when their owner has AI clips on, as one flow per clip
 * whose jobs run in turn:
 *
 *   1. ffmpeg: proxy        the original → the proxy Gemini sees
 *   2. analyze (clipper)    Gemini; returns the cut's request, or a skip
 *   3. ffmpeg: cut          runs the request analyze returns
 *   4. finalize (clipper)   saves the outcome to the clip; always runs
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
      // the two ffmpeg jobs share a queue, so they get their own.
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
            { clipJobId, runId, pipeline: true },
            {
              ...CLIPPER_JOB_OPTIONS.analyze,
              priority: CLIPPER_PRIORITY.auto,
              // With `pipeline` set it always returns the cut's request, or a skip.
              returns: ffmpegRequestOrSkipSchema,
            },
          ),
          // Trim the clip according to Gemini's output
          this.ffmpeg.deferredStep({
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
        `Clip ${clip.id} (${clip.game ?? 'unknown game'}): clip job ${clipJobId} in run ${runId}`,
      );
    }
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
}
