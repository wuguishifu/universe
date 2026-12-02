import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';

import { type UniverseQueue } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { MAX_EMBEDDING_INPUTS } from '@platform/embeddings-client-nest';
import { errorMessage } from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import {
  INSIGHTS_QUEUE_CONFIG,
  type InsightsQueueConfig,
} from '../../queues/queue-config';

import { EmbeddingQueueService } from './embedding-queue.service';
import { EmbeddingStoreService } from './embedding-store.service';

/**
 * Embeds whatever isn't embedded yet: the backfill, catch-up, normalizer and model changes, and
 * anything the live path missed. Runs every SWEEP_INTERVAL_MS, keeping at most
 * SWEEP_MAX_IN_FLIGHT batches queued.
 */
@Injectable()
export class SweepService implements OnModuleDestroy {
  private readonly logger = new Logger(SweepService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    private readonly store: EmbeddingStoreService,
    private readonly embeddingQueue: EmbeddingQueueService,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
    @Inject(INSIGHTS_QUEUE_CONFIG.storeEmbeddings.queueName)
    private readonly queue: UniverseQueue<
      InsightsQueueConfig,
      'storeEmbeddings'
    >,
  ) {}

  /** Starts sweeping, with one sweep right away. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(
      () => void this.sweep(),
      this.environmentService.environment.sweepIntervalMs,
    );
    void this.sweep();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** One sweep; overlapping calls share the one in progress. */
  sweep(): Promise<void> {
    this.running ??= this.runSweep()
      .catch((error) =>
        this.logger.error(`Sweep failed: ${errorMessage(error)}`),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async runSweep(): Promise<void> {
    const { sweepMaxInFlight } = this.environmentService.environment;
    // Parents wait in `waiting-children` while their embedding job is queued or running.
    const inFlight = await this.queue.getJobCountByTypes(
      'waiting-children',
      'waiting',
      'prioritized',
      'active',
      'delayed',
    );
    const slots = Math.max(0, sweepMaxInFlight - inFlight);
    const pending =
      slots > 0
        ? await this.store.claimPending({ limit: slots * MAX_EMBEDDING_INPUTS })
        : [];
    const batches = await this.embeddingQueue.enqueue(pending, 'sweep');
    const remaining = await this.store.countPending();

    if (batches > 0) {
      this.logger.log(
        `Queued ${pending.length} messages in ${batches} batches (${remaining} still to embed)`,
      );
    }
    if (remaining > 0 || inFlight > 0 || batches > 0) {
      this.trackingService.trackEvent({
        name: 'embedding_sweep-tick',
        extra: {
          pending: remaining,
          enqueued: pending.length,
          batches,
          inFlight,
        },
      });
    }
  }
}
