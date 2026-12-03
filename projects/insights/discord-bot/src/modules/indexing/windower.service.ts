import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  type DiscordScraper,
  errorMessage,
  WINDOWER_VERSION,
} from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../../config/environment';
import { InjectScraper } from '../scraper/scraper.module';

/** Most conversations redone per tick. */
const CONVERSATIONS_PER_TICK = 20;

/**
 * Redoes the windows of conversations whose messages changed (see insights-discord-scraper's
 * Windower) every WINDOWER_INTERVAL_MS. The sweep embeds the windows it writes.
 */
@Injectable()
export class WindowerService implements OnModuleDestroy {
  private readonly logger = new Logger(WindowerService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @InjectScraper() private readonly scraper: DiscordScraper,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
  ) {}

  /** Starts windowing, with one tick right away. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(
      () => void this.tick(),
      this.environmentService.environment.windowerIntervalMs,
    );
    void this.tick();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Marks conversations with windows from another WINDOWER_VERSION for redoing. */
  async markOutdated(): Promise<void> {
    const conversations = await this.scraper.windower.markOutdated();
    if (conversations === 0) return;
    this.logger.log(
      `Redoing the windows of ${conversations} conversations for windower v${WINDOWER_VERSION}`,
    );
    this.trackingService.trackEvent({
      name: 'windower-version-bump',
      properties: { windowerVersion: WINDOWER_VERSION },
      extra: { conversations },
    });
  }

  /** One tick; overlapping calls share the one in progress. */
  tick(): Promise<void> {
    this.running ??= this.runTick()
      .catch((error) =>
        this.logger.error(`Windowing failed: ${errorMessage(error)}`),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async runTick(): Promise<void> {
    const startedAt = Date.now();
    const dirty = await this.scraper.windower.findDirty(CONVERSATIONS_PER_TICK);
    if (dirty.length === 0) return;

    const totals = { upserted: 0, deleted: 0, unchanged: 0, failed: 0 };
    let redone = 0;
    for (const conversation of dirty) {
      try {
        const result = await this.scraper.windower.rewindow(conversation);
        totals.upserted += result.upserted;
        totals.deleted += result.deleted;
        totals.unchanged += result.unchanged;
        if (result.cleared) redone++;
      } catch (error) {
        // Stays marked, so the next tick tries it again.
        totals.failed++;
        this.logger.error(
          `Windowing ${conversation.conversationId} failed: ${errorMessage(error)}`,
        );
      }
    }
    const remaining = await this.scraper.windower.countDirty();
    const durationMs = Date.now() - startedAt;

    if (totals.upserted > 0 || totals.deleted > 0 || totals.failed > 0) {
      this.logger.log(
        `Windowed ${dirty.length} conversations: ${totals.upserted} windows written, ${totals.deleted} deleted, ${totals.unchanged} unchanged` +
          (totals.failed ? `, ${totals.failed} failed` : '') +
          ` (${remaining} conversations still to do, ${durationMs}ms)`,
      );
    }
    this.trackingService.trackEvent({
      name: 'windower-tick',
      extra: {
        conversations: dirty.length,
        cleared: redone,
        ...totals,
        remaining,
        durationMs,
      },
    });
  }
}
