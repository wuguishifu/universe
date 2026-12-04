import { type REST } from 'discord.js';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import { AuthorsRefresher } from './authors-refresher';
import { Backfiller } from './backfiller';
import { CatchUp } from './catch-up';
import { DiscordApi } from './discord-api';
import { InsightsStore, type RemoveImageObjects } from './insights-store';
import { MessageIngestor } from './message-ingestor';
import { NameDirectory } from './name-directory';
import { ThreadDiscovery } from './thread-discovery';
import { type ScraperLogger, type TrackEvent } from './tracking';
import { Windower } from './windower';

export type DiscordScraper = {
  api: DiscordApi;
  store: InsightsStore;
  names: NameDirectory;
  ingestor: MessageIngestor;
  authors: AuthorsRefresher;
  threads: ThreadDiscovery;
  backfiller: Backfiller;
  catchUp: CatchUp;
  windower: Windower;
};

/**
 * Builds the scraper's parts around one REST client (so they share its rate limit buckets) and
 * one database.
 */
export function createDiscordScraper({
  rest,
  db,
  track,
  logger,
  removeImageObjects,
}: {
  rest: REST;
  db: PostgresJsDatabase;
  track: TrackEvent;
  logger: ScraperLogger;
  /** Deletes images' S3 copies once their rows are gone (see InsightsStore). */
  removeImageObjects?: RemoveImageObjects;
}): DiscordScraper {
  const api = new DiscordApi(rest);
  const store = new InsightsStore(db, { removeImageObjects });
  const names = new NameDirectory(api, store);
  const ingestor = new MessageIngestor(store, names);
  const authors = new AuthorsRefresher(api, store, track, logger);
  const threads = new ThreadDiscovery(api, store, logger);
  return {
    api,
    store,
    names,
    ingestor,
    authors,
    threads,
    backfiller: new Backfiller(
      api,
      store,
      ingestor,
      authors,
      threads,
      track,
      logger,
    ),
    catchUp: new CatchUp(api, store, ingestor, threads, track, logger),
    windower: new Windower(db),
  };
}
