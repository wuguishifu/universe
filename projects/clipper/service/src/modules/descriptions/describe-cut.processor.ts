import { WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { DelayedError, UnrecoverableError } from 'bullmq';

import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import { DescriptionsStore } from '../../store/descriptions.store';
import { messageOf } from '../common/message-of';

import { DescribeError, DescriberService } from './describer.service';
import { DescriptionsService } from './descriptions.service';

/** Mostly waiting on Gemini. Fewer than analyze's, so new clips' analysis isn't held up. */
const CONCURRENCY = 3;
/** Once the daily cap lifts, waiting cuts start over this long rather than all at once. */
const CAP_RESUME_SPREAD_MS = 10 * 60 * 1000;

@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'describeCut', {
  concurrency: CONCURRENCY,
})
export class DescribeCutProcessor
  extends WorkerHost
  implements OnModuleDestroy
{
  private readonly logger = new Logger(DescribeCutProcessor.name);
  private readonly abortController = new AbortController();

  constructor(
    private readonly store: DescriptionsStore,
    private readonly describer: DescriberService,
    private readonly descriptions: DescriptionsService,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  onModuleDestroy() {
    this.abortController.abort(new Error('clipper-service is shutting down'));
  }

  override async process(
    job: ClipperQueueJob<'describeCut'>,
    token?: string,
  ): Promise<void> {
    const { cutId, attempt } = job.data;
    const start = await this.store.start(
      cutId,
      attempt,
      this.environmentService.environment.clipperDailySpendLimitUsd,
    );
    if (start.status === 'skip') {
      this.logger.debug(`Skipping cut ${cutId}: ${start.reason}`);
      return;
    }
    if (start.status === 'described') {
      await this.descriptions.resumeEmbedding(cutId);
      return;
    }
    if (start.status === 'over_cap') {
      this.logger.warn(
        `Spent $${start.spentUsd.toFixed(2)} today, the limit; cut ${cutId} waits until tomorrow (UTC)`,
      );
      // Doesn't use up an attempt.
      await job.moveToDelayed(
        start.resumeAt + Math.random() * CAP_RESUME_SPREAD_MS,
        token,
      );
      throw new DelayedError();
    }

    let cost = 0;
    let described;
    try {
      described = await this.describer.describe({
        ...start,
        signal: this.abortController.signal,
        onCost: async (usd) => {
          cost += usd;
          await this.store.addCost(cutId, usd);
        },
      });
    } catch (error) {
      const final =
        (error instanceof DescribeError && !error.retryable) ||
        job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      this.logger[final ? 'error' : 'warn'](
        `Cut ${cutId}: describing it failed${final ? '' : ', will retry'}: ${messageOf(error)}`,
      );
      if (!final) throw error;
      await this.store.fail(cutId, attempt, messageOf(error));
      this.trackingService.trackEvent({
        name: 'clipper_cut-describe-failed',
        properties: { cutId },
        extra: { error: messageOf(error), costUsd: cost },
      });
      throw new UnrecoverableError(messageOf(error));
    }

    const claim = await this.store.save(cutId, attempt, described);
    if (!claim) {
      this.logger.debug(
        `Cut ${cutId}: attempt ${attempt}'s description isn't needed any more ($${cost.toFixed(4)})`,
      );
      return;
    }
    this.logger.log(`Cut ${cutId}: described for $${cost.toFixed(4)}`);
    this.trackingService.trackEvent({
      name: 'clipper_cut-described',
      properties: { cutId, model: described.model },
      extra: { costUsd: cost, length: described.text.length },
    });
    await this.descriptions.embed(claim);
  }
}
