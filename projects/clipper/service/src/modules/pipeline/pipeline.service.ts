import { Injectable, Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { FlowClient, jobStep, pipeEnd } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { api, type Doc } from '@platform/convex-contracts';
import { FfmpegClient } from '@platform/ffmpeg-client-nest';
import { ffmpegRequestOrSkipSchema } from '@platform/ffmpeg-contracts';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_PRIORITY,
  CLIPPER_QUEUE_CONFIG,
  type ClipStatus,
  createProxyS3Key,
  createRawS3Key,
  type PipelineStage,
  type ProcessClip,
  type RunOptionsInput,
  runOptionsSchema,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import { PROMPT_VERSION } from '../analysis/prompt';
import { clipSha256 } from '../clips/clip-sha256';
import { ConvexService } from '../common/convex.service';

import { proxyRequest } from './pipeline-requests';

/**
 * What the pipeline analyzes with. Changing these (or PROMPT_VERSION) starts a new 'auto' run, so
 * runs stay comparable.
 */
export const PIPELINE_OPTIONS: RunOptionsInput = {};

export type Processed = {
  clipJobId: string;
  runId: string;
  stage: PipelineStage;
  queued: boolean;
};

/**
 * Sends recordings through the pipeline, as one flow per clip whose jobs run in turn:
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
    private readonly convex: ConvexService,
    private readonly s3: S3Service,
    private readonly flows: FlowClient,
    private readonly ffmpeg: FfmpegClient,
    private readonly trackingService: TrackingService,
    private readonly environmentService: EnvironmentService,
  ) {}

  async process(clip: ProcessClip): Promise<Processed | 'not_uploaded'> {
    const bucket = this.environmentService.environment.clipperS3Bucket;
    const raw = { bucket, key: createRawS3Key(clip.sha256) };
    const proxy = { bucket, key: createProxyS3Key(clip.sha256) };
    const head = await this.s3.headObject(raw);
    if (!head) return 'not_uploaded';
    // Throws for a clip too long to proxy, before anything's saved.
    const proxyJob = proxyRequest({
      raw,
      proxy,
      durationSec: clip.durationSec,
    });

    const options = runOptionsSchema.parse(PIPELINE_OPTIONS);
    const added = await this.convex.mutation(api.clipper.pipeline.add, {
      clip: { ...clip, ...proxy },
      raw: { ...raw, sizeBytes: head.sizeBytes },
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
          // Update the record in convex
          pipeEnd(
            CLIPPER_QUEUE_CONFIG,
            'finalize',
            { clipJobId },
            CLIPPER_JOB_OPTIONS.finalize,
          ),
        ],
      });
      this.logger.log(
        `Clip ${clip.sha256.slice(0, 12)} (${clip.game ?? 'unknown game'}): clip job ${clipJobId} in run ${runId}`,
      );
    }
    return { clipJobId, runId, stage: added.stage, queued: added.queue };
  }

  async get(sha256: string): Promise<ClipStatus | null> {
    const clip = await this.convex.query(api.clipper.pipeline.getClip, {
      sha256,
    });
    return clip ? toClipStatus(clip) : null;
  }
}

function toClipStatus(clip: Doc<'clipperClips'>): ClipStatus {
  const { pipeline } = clip;
  return {
    sha256: clipSha256(clip),
    durationSec: clip.durationSec,
    game: clip.game,
    recordedAt: clip.recordedAt,
    pipeline: pipeline && {
      stage: pipeline.stage,
      clipJobId: pipeline.clipJobId,
      runId: pipeline.runId,
      error: pipeline.error,
      failedAt: pipeline.failedAt,
      cuts: pipeline.cuts,
      updatedAt: new Date(pipeline.updatedAt).toISOString(),
    },
  };
}
