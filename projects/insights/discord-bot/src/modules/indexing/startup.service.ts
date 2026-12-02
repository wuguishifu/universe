import { Injectable, Logger } from '@nestjs/common';
import { Once } from 'necord';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  type DiscordScraper,
  errorMessage,
  NORMALIZER_VERSION,
} from '@projects/insights-discord-scraper';

import { SweepService } from '../embedding/sweep.service';
import { InjectScraper } from '../scraper/scraper.module';

import { WhitelistService } from './whitelist.service';

/**
 * Once connected: rewrites embed_text left by an older normalizer, refreshes member names, catches
 * up on what was said while offline, and then starts the sweep, which embeds all of that. Live
 * messages are indexed throughout; storing one twice is harmless.
 */
@Injectable()
export class StartupService {
  private readonly logger = new Logger(StartupService.name);
  /** Before the client logs in, so every message the live indexer stores was sent after it. */
  private readonly listeningSince = new Date();

  constructor(
    @InjectScraper() private readonly scraper: DiscordScraper,
    private readonly whitelist: WhitelistService,
    private readonly sweep: SweepService,
    private readonly trackingService: TrackingService,
  ) {}

  @Once('clientReady')
  async onReady(): Promise<void> {
    try {
      await this.whitelist.refresh();
      await this.renormalize();
      await this.refreshAuthors();
      await this.scraper.catchUp.run(this.listeningSince);
    } catch (error) {
      this.logger.error(`Startup failed: ${errorMessage(error)}`);
    }
    // Even after a failure: whatever is stored still needs embedding.
    this.sweep.start();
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
