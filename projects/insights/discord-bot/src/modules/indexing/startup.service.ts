import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Once } from 'necord';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  type DiscordScraper,
  errorMessage,
  IMAGE_EXTRACTOR_VERSION,
  NORMALIZER_VERSION,
} from '@projects/insights-discord-scraper';

import { SweepService } from '../embedding/sweep.service';
import { ImageCopyService } from '../images/image-copy.service';
import { InjectScraper } from '../scraper/scraper.module';

import { WhitelistService } from './whitelist.service';
import { WindowerService } from './windower.service';

const STARTUP_RETRY_BASE_MS = 5_000;
const STARTUP_RETRY_MAX_MS = 5 * 60_000;

/**
 * Once connected: rewrites embed_text left by an older normalizer, redoes the images an older
 * image extractor found (which is also how existing messages' images are first found), marks
 * windows from an older windower for redoing, refreshes member names, catches up on what was said
 * while offline (retrying until that succeeds), and then starts the windower, the image copier and
 * the sweep, which window, copy and embed all of that. Live messages are indexed throughout;
 * storing one twice is harmless.
 */
@Injectable()
export class StartupService implements OnModuleDestroy {
  private readonly logger = new Logger(StartupService.name);
  private stopped = false;
  /** Before the client logs in, so every message the live indexer stores was sent after it. */
  private readonly listeningSince = new Date();

  constructor(
    @InjectScraper() private readonly scraper: DiscordScraper,
    private readonly whitelist: WhitelistService,
    private readonly sweep: SweepService,
    private readonly windower: WindowerService,
    private readonly imageCopy: ImageCopyService,
    private readonly trackingService: TrackingService,
  ) {}

  @Once('clientReady')
  async onReady(): Promise<void> {
    // Every step is safe to repeat, and only runs once per connection, so a transient failure
    // (Postgres or Discord briefly unreachable) is retried rather than leaving messages sent
    // while offline unindexed until the next restart.
    let prepared = false;
    // After a partial catch-up, just the conversations that failed.
    let retryOnly: Set<string> | undefined;
    for (let attempt = 1; !this.stopped; attempt++) {
      try {
        if (!prepared) {
          await this.whitelist.refresh();
          await this.renormalize();
          await this.reextractImages();
          await this.windower.markOutdated();
          await this.refreshAuthors();
          prepared = true;
        }
        const { failedConversationIds, threadListingFailed } =
          await this.scraper.catchUp.run(this.listeningSince, retryOnly);
        if (failedConversationIds.length === 0 && !threadListingFailed) break;
        retryOnly = threadListingFailed
          ? undefined
          : new Set(failedConversationIds);
        throw new Error(
          threadListingFailed
            ? 'listing active threads failed'
            : `${failedConversationIds.length} conversations failed to catch up`,
        );
      } catch (error) {
        const delayMs = Math.min(
          STARTUP_RETRY_BASE_MS * 2 ** (attempt - 1),
          STARTUP_RETRY_MAX_MS,
        );
        this.logger.error(
          `Startup failed (attempt ${attempt}), retrying in ${delayMs / 1000}s: ${errorMessage(error)}`,
        );
        // Meanwhile: whatever is stored still needs windowing and embedding.
        this.start();
        await new Promise((resolve) => setTimeout(resolve, delayMs).unref());
      }
    }
    this.start();
  }

  onModuleDestroy() {
    this.stopped = true;
  }

  private start(): void {
    this.windower.start();
    this.imageCopy.start();
    this.sweep.start();
  }

  private async reextractImages(): Promise<void> {
    const startedAt = Date.now();
    const messages = await this.scraper.ingestor.reextractImages();
    if (messages === 0) return;
    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `Found the images of ${messages} messages for image extractor v${IMAGE_EXTRACTOR_VERSION} (${durationMs}ms)`,
    );
    this.trackingService.trackEvent({
      name: 'image-extractor-version-bump',
      properties: { imageExtractorVersion: IMAGE_EXTRACTOR_VERSION },
      extra: { messages, durationMs },
    });
  }

  private async renormalize(): Promise<void> {
    const startedAt = Date.now();
    const rows = await this.scraper.ingestor.renormalize();
    if (rows === 0) return;
    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `Rewrote embed_text of ${rows} messages for normalizer v${NORMALIZER_VERSION} (${durationMs}ms)`,
    );
    this.trackingService.trackEvent({
      name: 'renormalize-finished',
      properties: { normalizerVersion: NORMALIZER_VERSION },
      extra: { rows, durationMs },
    });
  }

  private async refreshAuthors(): Promise<void> {
    const channels = await this.scraper.store.listEnabled();
    const guildIds = new Set(channels.map((channel) => channel.containerId));
    for (const guildId of guildIds) {
      try {
        await this.scraper.authors.refresh(guildId);
      } catch (error) {
        this.logger.warn(
          `[${guildId}] Couldn't refresh members: ${errorMessage(error)}`,
        );
      }
    }
  }
}
