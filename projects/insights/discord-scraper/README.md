# insights-discord-scraper

Reads Discord messages, members and threads over Discord's HTTP API and stores them in the
`insights` schema, for [insights-discord-bot](../discord-bot) and its scripts. It has no Nest
dependencies: `createDiscordScraper({ rest, db, track, logger, removeImageObjects })` builds every
part around one `@discordjs/rest` client (so they share its rate limit buckets) and one Drizzle
database. `removeImageObjects` deletes images' S3 copies once their rows are gone; the app owns S3.

## How it works

- [`MessageIngestor`](src/lib/message-ingestor.ts): the one way messages get stored. Maps a
  Discord message to a row ([`messages.ts`](src/lib/messages.ts)), works out its `embed_text`
  ([`normalize.ts`](src/lib/normalize.ts)) and its images ([`images.ts`](src/lib/images.ts), a pure
  function with its own tests), and upserts it by Discord ID, so storing a message again only
  updates it. The store keeps `insights.images` in step in the same transaction.
- [`normalizeImage`](src/lib/image-normalize.ts): turns a downloaded image into the WebP master
  and thumbnail the bot keeps (with sharp).
- [`Backfiller`](src/lib/backfiller.ts): pages each enabled channel's history (and its active and
  archived threads) backwards, saving its cursor after every page.
- [`CatchUp`](src/lib/catch-up.ts): pages forwards from the newest stored message of each indexed
  conversation sent before the bot started listening, so messages stored live during startup
  don't hide what was said offline.
- [`AuthorsRefresher`](src/lib/authors-refresher.ts): copies a server's members into
  `insights.authors`, and marks the ones no longer listed as having left.
- [`NameDirectory`](src/lib/name-directory.ts): names for the users, roles and channels a batch of
  messages mentions.
- [`Windower`](src/lib/windower.ts): keeps `insights.windows` in step with the messages. Every
  message write in [`InsightsStore`](src/lib/insights-store.ts) marks its conversation
  (`windows_dirty_from`); the windower redoes a marked conversation from the session holding that
  time, writes the windows that changed, and clears the marker unless something touched it
  meanwhile. How windows are cut and rendered is [`windows.ts`](src/lib/windows.ts), a pure
  function with its own tests.
- [`readableTexts`](src/lib/readable-text.ts): message content with mentions named, for window
  transcripts and search results (also exported as `./readable-text`).
- [`DiscordApi`](src/lib/discord-api.ts): the Discord routes it reads, plus refreshing expired
  attachment URLs. Responses are typed by discord-api-types, not validated.

## Commands

```sh
nx test insights-discord-scraper
```
