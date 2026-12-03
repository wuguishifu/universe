# insights-discord-bot

A Discord bot that indexes the messages of whitelisted channels for semantic search: it stores each
message in Postgres (the `insights` schema) and embeds it with the
[embeddings worker](../../../platform/embeddings/worker). Searching is
[`@projects/insights-search`](../search)'s job; this bot only fills the index.

## How it works

```plaintext
Discord gateway ──► LiveIndexerService (raw MESSAGE_CREATE / UPDATE / DELETE)
                      │ whitelisted channel or one of its threads?
                      ▼
                    MessageIngestor (insights-discord-scraper)
                      upsert insights.messages: columns + raw payload + embed_text
                      │
                      ▼  new or changed embed_text
                    EmbeddingQueueService ──► BullMQ flow
                      child: embeddings worker (≤128 texts)
                      parent: StoreEmbeddingsProcessor ──► insights.message_embeddings (halfvec(1024))

SweepService (every SWEEP_INTERVAL_MS): queues whatever still lacks a current embedding
backfill script: pages channel history into insights.messages; the sweep embeds it
```

- **Whitelist**: `insights.conversations` rows with `enabled`, edited with the `channels` script.
  Threads (and forum posts) of an enabled channel are indexed too, and found as they appear.
- **What's stored**: Discord's default, reply, slash-command-reply and thread-starter messages, with
  the full message object in `raw` (replies, embeds, stickers and all), so other ways of embedding
  (with reply context, or windows of conversation) can be built later without a rescrape.
- **What's embedded**: `embed_text`, the content with mentions, emoji, slash commands and timestamps
  turned into text. Bots, webhooks, and messages with fewer than 3 characters once mentions and
  emoji are dropped get no `embed_text` and no vector. Rules are in
  [`normalize.ts`](../discord-scraper/src/lib/normalize.ts); bump `NORMALIZER_VERSION` when they
  change and the bot rewrites every row on its next start.
- **Edits and deletes**: an edit updates the row, and the sweep re-embeds it if `embed_text`
  changed. A delete removes the row and its vectors (the analytics event keeps the deleted content).
- **Members**: `insights.authors` mirrors each server's members (needs the Server Members intent), so
  names and nicknames resolve without asking Discord per message. `author_name` on a message is
  the name at the time it was stored.
- **On startup**: rewrites rows from an older normalizer, refreshes members, then catches up every
  indexed conversation from its newest stored message, before starting the sweep. Failures are
  retried with backoff (a failed conversation on its own) until every conversation has caught
  up; the sweep starts after the first attempt either way. Messages deleted
  while the bot was offline, and threads created and archived meanwhile, aren't seen; a backfill
  `--rescan` finds the threads.
- **The sweep** keeps at most `SWEEP_MAX_IN_FLIGHT` batches queued, so a backlog doesn't crowd out
  other users of the embeddings worker (whose search queries run first anyway). A queued batch
  marks its rows for `EMBED_LEASE_MS`; a batch that fails after its retries marks its rows failed
  until their text changes.
- **Models**: vectors are stored per model (`EMBEDDING_MODEL`), and a result from any other model is
  refused. To switch models, point the worker and the bot at the new one: the sweep fills in the new
  model's vectors next to the old ones.

The schema is in
[`platform/postgres/db/src/schemas/insights.ts`](../../../platform/postgres/db/src/schemas/insights.ts).

## Environment

See [`.env.example`](.env.example). The Discord application needs the **Message Content** and
**Server Members** intents switched on, and the bot needs View Channel and Read Message History in
the indexed channels (plus Manage Threads to read archived private threads).

## Commands

```sh
nx serve insights-discord-bot
nx test insights-discord-scraper

# the whitelist
nx channels insights-discord-bot list
nx channels insights-discord-bot add <channel id>       # a text, announcement, voice or forum channel
nx channels insights-discord-bot remove <channel id>    # stops indexing; keeps what's stored
nx channels insights-discord-bot purge <channel id> --yes

# history: resumes where it stopped; the running bot's sweep embeds what it stores
nx backfill insights-discord-bot [--channel=<id> ...] [--concurrency=3]
nx backfill insights-discord-bot --rescan    # all history again: picks up edits and new message types

# try a query (needs the embeddings worker)
nx search insights-discord-bot "who wants to play games later" [--limit=10] [--context=2] [--channel=<id>]
```

The scripts run with the bot's environment and ship in its image as `backfill.js`, `channels.js`
and `search.js`. The backfill shares the bot's token and so its rate limits; Discord's 429s are
waited out, so it's safe to run while the bot is up.

## Not built yet

- Search filtered by what the searcher may see in Discord (for now, only whitelist channels everyone
  who can search may read).
- Finding messages deleted while the bot was offline.
- Managing the whitelist from Discord with a slash command.
- Embedding with reply context, or windows of conversation (`windows` / `window_embeddings`).
