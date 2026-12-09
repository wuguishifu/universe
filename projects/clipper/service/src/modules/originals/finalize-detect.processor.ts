import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { OriginalsStore } from '../../store/originals.store';
import { reportRunFinished } from '../analysis/run-finished';

/**
 * The last job of an auto detect. Analyze saves what it found and ends the detect itself; its
 * child is set to let this run whatever happened, so a detect whose proxy failed, or whose analyze
 * gave up, ends failed here rather than looking like it's looking forever.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'finalizeDetect', { concurrency: 4 })
export class FinalizeDetectProcessor extends WorkerHost {
  private readonly logger = new Logger(FinalizeDetectProcessor.name);

  constructor(
    private readonly store: OriginalsStore,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  override async process(
    job: ClipperQueueJob<'finalizeDetect'>,
  ): Promise<void> {
    const { clipJobId } = job.data;
    const [failure] = Object.values(
      (await job.getIgnoredChildrenFailures()) ?? {},
    );
    const error = failure ?? "Auto detect didn't finish";
    const { state, run } = await this.store.failDetect(clipJobId, error);
    if (run) reportRunFinished(this.logger, this.trackingService, run);
    this.trackingService.trackEvent({
      name: 'clipper_detect-finished',
      properties: { clipJobId, state },
      extra: { durationMs: Date.now() - job.timestamp },
    });
    this.logger[state === 'done' ? 'log' : 'warn'](
      `Clip job ${clipJobId}: auto detect ${state}${state === 'done' ? '' : `: ${error}`}`,
    );
  }
}
