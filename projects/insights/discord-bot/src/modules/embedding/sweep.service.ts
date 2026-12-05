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

import {
  EmbeddingQueueService,
  IMAGE_EMBED_BATCH,
  textItems,
} from './embedding-queue.service';
import { EmbeddingStoreService } from './embedding-store.service';
import { ImageEmbeddingStoreService } from './image-embedding-store.service';
import { WindowEmbeddingStoreService } from './window-embedding-store.service';

/**
 * Embeds whatever isn't embedded yet: the backfill, catch-up, normalizer and model changes,
 * anything the live path missed, and windows and images (which only the sweep embeds). Runs every
 * SWEEP_INTERVAL_MS, keeping at most SWEEP_MAX_IN_FLIGHT batches queued. Messages take the free
 * slots first, then windows, then images, so message search stays current while a big batch of
 * windows is redone or a backlog of images embedded.
 */
@Injectable()
export class SweepService implements OnModuleDestroy {
  private readonly logger = new Logger(SweepService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    private readonly messageStore: EmbeddingStoreService,
    private readonly windowStore: WindowEmbeddingStoreService,
    private readonly imageStore: ImageEmbeddingStoreService,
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
    const messages =
      slots > 0
        ? await this.messageStore.claimPending({
            limit: slots * MAX_EMBEDDING_INPUTS,
          })
        : [];
    const messageBatches = await this.embeddingQueue.enqueue(
      textItems(messages),
      'sweep',
      'message',
    );
    const windowSlots = slots - messageBatches;
    const windows =
      windowSlots > 0
        ? await this.windowStore.claimPending({
            limit: windowSlots * MAX_EMBEDDING_INPUTS,
          })
        : [];
    const windowBatches = await this.embeddingQueue.enqueue(
      textItems(windows),
      'sweep',
      'window',
    );
    const imageSlots = windowSlots - windowBatches;
    const images =
      imageSlots > 0
        ? await this.imageStore.claimPending({
            limit: imageSlots * IMAGE_EMBED_BATCH,
          })
        : [];
    const imageBatches = await this.embeddingQueue.enqueue(
      this.embeddingQueue.imageItems(images),
      'sweep',
      'image',
    );
    const [messagesLeft, windowsLeft, imagesLeft] = await Promise.all([
      this.messageStore.countPending(),
      this.windowStore.countPending(),
      this.imageStore.countPending(),
    ]);
    const batches = messageBatches + windowBatches + imageBatches;

    if (batches > 0) {
      this.logger.log(
        `Queued ${messages.length} messages, ${windows.length} windows and ${images.length} images in ${batches} batches (${messagesLeft} messages, ${windowsLeft} windows and ${imagesLeft} images still to embed)`,
      );
    }
    if (
      messagesLeft > 0 ||
      windowsLeft > 0 ||
      imagesLeft > 0 ||
      inFlight > 0 ||
      batches > 0
    ) {
      this.trackingService.trackEvent({
        name: 'embedding_sweep-tick',
        extra: {
          pending: messagesLeft,
          pendingWindows: windowsLeft,
          pendingImages: imagesLeft,
          enqueued: messages.length,
          enqueuedWindows: windows.length,
          enqueuedImages: images.length,
          batches,
          inFlight,
        },
      });
    }
  }
}
