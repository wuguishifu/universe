import { Global, Inject, Logger, Module } from '@nestjs/common';
import { type REST } from 'discord.js';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  createDiscordScraper,
  type DiscordScraper,
} from '@projects/insights-discord-scraper';

/**
 * The REST client the scraper uses. The bot passes its gateway client's, so both share rate
 * limits; scripts make their own.
 */
export const DISCORD_REST = Symbol('DISCORD_REST');
export const DISCORD_SCRAPER = Symbol('DISCORD_SCRAPER');

export const InjectScraper = () => Inject(DISCORD_SCRAPER);

/** Provides the scraper app-wide. Needs DISCORD_REST, UNIVERSE_DB and TrackingService. */
@Global()
@Module({
  providers: [
    {
      provide: DISCORD_SCRAPER,
      inject: [DISCORD_REST, UNIVERSE_DB, TrackingService],
      useFactory: (
        rest: REST,
        db: UniverseDb,
        tracking: TrackingService,
      ): DiscordScraper =>
        createDiscordScraper({
          rest,
          db,
          track: (event) => tracking.trackEvent(event),
          logger: new Logger('DiscordScraper'),
        }),
    },
  ],
  exports: [DISCORD_SCRAPER],
})
export class ScraperModule {}
