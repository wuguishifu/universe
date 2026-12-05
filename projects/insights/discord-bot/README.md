# insights-discord-bot

A Discord bot that indexes the messages of whitelisted channels for semantic search: it stores each
message in Postgres (the `insights` schema), cuts conversations into overlapping windows, copies the
images people post to S3, and embeds messages and windows (text) and images with the
[embeddings workers](../../../platform/embeddings/worker). Searching is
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

WindowerService (every WINDOWER_INTERVAL_MS): redoes insights.windows of conversations whose
  messages changed (windows_dirty_from, set by every message write)
ImageCopyService (every IMAGE_COPY_INTERVAL_MS): copies insights.images rows (found when their
  message is stored) to S3: refresh Discord URLs ──► download ──► WebP master + thumbnail
SweepService (every SWEEP_INTERVAL_MS): queues messages, then windows, then copied images, still
  lacking a current embedding ──► same flow (images: the image worker, ≤4 per batch)
  ──► insights.message_embeddings / window_embeddings / image_embeddings (halfvec(2048))
backfill script: pages channel history into insights.messages; the windower, copier and sweep do the rest
```

- **Whitelist**: `insights.conversations` rows with `enabled`, edited with the `channels` script.
  Threads (and forum posts) of an enabled channel are indexed too, and found as they appear.
- **What's stored**: Discord's default, reply, slash-command-reply and thread-starter messages, with
  the full message object in `raw` (replies, embeds, stickers and all), so other ways of embedding
  can be built later without a rescrape.
- **What's embedded**: `embed_text`, the content with mentions, emoji, slash commands and timestamps
  turned into text. Bots, webhooks, and messages with fewer than 3 characters once mentions and
  emoji are dropped get no `embed_text` and no vector. Rules are in
  [`normalize.ts`](../discord-scraper/src/lib/normalize.ts); bump `NORMALIZER_VERSION` when they
  change and the bot rewrites every row on its next start.
- **Windows**: runs of up to 10 consecutive messages (or about 512 tokens) from one channel or
  thread, overlapping by 3, rendered as a transcript (`alice: …`, with a quote of a replied-to
  message from outside the window) and embedded as one vector, so a search can match meaning spread
  over several messages. They never span a gap of 30 minutes or more, and leave out bots. Rules are
  in [`windows.ts`](../discord-scraper/src/lib/windows.ts); bump `WINDOWER_VERSION` when they
  change and the bot redoes every conversation on its next start. Each message write marks its
  conversation (`windows_dirty_from`) in the same transaction, and the windower redoes it from the
  session holding that time, a page at a time, writing only windows that changed. Renaming a
  channel or thread redoes its windows (and its threads') from the start, since headers show names. Conversations mid-backfill wait
  until it finishes. The last window of a session isn't embedded until it's full or the session has
  been quiet for 30 minutes.
- **Images**: a message's image attachments, and the still thumbnails of GIFs that links unfurl into
  (Discord's `gifv` embeds: Tenor, Klipy, imgur), get an `insights.images` row each when it's
  stored, unless they're smaller than 64px on a side or 128×128 in all, or a bot posted them. Rules
  are in [`images.ts`](../discord-scraper/src/lib/images.ts); bump `IMAGE_EXTRACTOR_VERSION` when
  they change and the bot redoes every message's images on its next start (which is also how
  messages stored before images existed got theirs). Discord's attachment URLs expire, so the
  copier keeps a copy of each in `IMAGES_BUCKET` (`discord/<message id>/<image id>/master.webp`, at
  most 2048px, transparency on white, a GIF's first frame, and `thumb.webp`, at most 384px),
  refreshing the URL first. An image that's gone or won't decode is marked failed and left; anything
  else is retried when its claim's lease runs out. The image worker embeds the master, and the
  vector is kept with the master's SHA-256. Text and image vectors are in different spaces, so they
  aren't searched together.
- **Edits and deletes**: an edit updates the row, and the sweep re-embeds it if `embed_text`
  changed; its windows (and those of replies to it) are redone, and an attachment it removed loses
  its image row and copies. A delete removes the row, its vectors and its images' rows, then their
  copies once that's committed (a failure there is reported as `image_object-delete-failed` and the
  copies are left behind). The analytics event keeps the deleted content.
- **Members**: `insights.authors` mirrors each server's members (needs the Server Members intent), so
  names and nicknames resolve without asking Discord per message. `author_name` on a message is
  the name at the time it was stored.
- **On startup**: rewrites rows from an older normalizer, finds the images of rows from an older
  image extractor, marks windows from an older windower for redoing, refreshes members, then
  catches up every indexed conversation from its newest stored message, before starting the
  windower, the image copier and the sweep. Failures are
  retried with backoff (a failed conversation on its own) until every conversation has caught
  up; the windower and sweep start after the first attempt either way. Messages deleted
  while the bot was offline, and threads created and archived meanwhile, aren't seen; a backfill
  `--rescan` finds the threads.
- **The sweep** keeps at most `SWEEP_MAX_IN_FLIGHT` batches queued, so a backlog doesn't crowd out
  other users of the embeddings workers (whose search queries run first anyway). Messages take the
  free slots before windows, and windows before images, so message search stays current while
  windows are redone or images embedded. Image batches hold 4 images, since a search waits behind a
  whole job and the image worker takes about a second an image. A queued batch marks its rows for
  `EMBED_LEASE_MS`; a batch that fails after its retries marks its rows failed until their input
  changes, as does an image the worker couldn't read. A job that stalled (its worker restarted
  mid-job) is queued again instead.
- **Models**: vectors are stored per model (`EMBEDDING_MODEL` for messages and windows,
  `IMAGE_EMBEDDING_MODEL` for images, which includes the image worker's `#px` size), and a result
  from any other model is refused. To switch models, point the worker and the bot at the new one:
  the sweep fills in the new model's vectors next to the old ones.

The schema is in
[`insights-db-schema`](../db-schema/src/schema.ts).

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

# try a query (needs the embeddings worker; images, the image worker)
nx search insights-discord-bot "who wants to play games later" [--mode=fused|windows|messages|images] [--limit=10] [--context=2] [--channel=<id>]
```

The scripts run with the bot's environment and ship in its image as `backfill.js`, `channels.js`
and `search.js`. The backfill shares the bot's token and so its rate limits; Discord's 429s are
waited out, so it's safe to run while the bot is up.

## Not built yet

- Images in videos, link previews (YouTube, articles), forwarded messages and stickers.
- Image and caption embedded together.
- Removing copies whose delete failed (they're reported, not retried).
- Search filtered by what the searcher may see in Discord (for now, only whitelist channels everyone
  who can search may read).
- Finding messages deleted while the bot was offline.
- Managing the whitelist from Discord with a slash command.
