import { Logger } from '@nestjs/common';
import { type RateLimitData, RESTEvents } from 'discord.js';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  DEFAULT_BACKFILL_CONCURRENCY,
  type DiscordScraper,
} from '@projects/insights-discord-scraper';

import { DISCORD_SCRAPER } from '../modules/scraper/scraper.module';

import { runScript, stringList, UsageError } from './run-script';
import { ScriptsModule } from './scripts.module';

/** Rate limit waits at least this long are logged, so a long pause doesn't look like a hang. */
const LOG_RATE_LIMIT_MS = 5_000;

void runScript(
  // Doesn't embed: the bot's sweep embeds whatever this stores.
  ScriptsModule,
  {
    usage:
      'nx backfill insights-discord-bot [--channel=<id> ...] [--rescan] [--concurrency=<n>]',
    options: {
      channel: { type: 'string', multiple: true },
      rescan: { type: 'boolean', default: false },
      concurrency: {
        type: 'string',
        default: String(DEFAULT_BACKFILL_CONCURRENCY),
      },
    },
  },
  async (app, { values }) => {
    const logger = new Logger('Backfill');
    const scraper = app.get<DiscordScraper>(DISCORD_SCRAPER);
    const tracking = app.get(TrackingService);

    const concurrency = Number(values.concurrency);
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new UsageError('--concurrency must be a positive integer');
    }
    const channelIds = stringList(values.channel);
    const rescan = values.rescan === true;

    // Time spent waiting on Discord's rate limits, to see whether concurrency is worth raising.
    let rateLimitedMs = 0;
    scraper.api.rest.on(RESTEvents.RateLimited, (info: RateLimitData) => {
      rateLimitedMs += info.timeToReset;
      if (info.timeToReset >= LOG_RATE_LIMIT_MS) {
        logger.warn(
          `Rate limited by Discord for ${Math.round(info.timeToReset / 1000)}s (${info.global ? 'global' : info.route})`,
        );
      }
    });

    const summary = await scraper.backfiller.run({
      channelIds,
      rescan,
      concurrency,
    });
    logger.log(
      `Stored ${summary.messages} messages from ${summary.conversations - summary.skipped} conversations (${summary.failed} failed, ${summary.skipped} already finished) in ${Math.round(summary.durationMs / 1000)}s, ${Math.round(rateLimitedMs / 1000)}s of it rate limited`,
    );
    tracking.trackEvent({
      name: 'backfill-finished',
      properties: { rescan, channels: channelIds.length || null },
      extra: { ...summary, rateLimitedMs, concurrency },
    });
    if (summary.failed > 0) {
      throw new Error(
        `${summary.failed} conversations failed; run it again to retry them`,
      );
    }
  },
);
