# insights-search

Semantic search over the messages in the `insights` schema, which
[insights-discord-bot](../discord-bot) fills. janktm-service serves it to janktm-web.

## How it works

1. Embed the query with `EmbeddingsClient.embedQuery(query, { instruction: INSIGHTS_QUERY_INSTRUCTION })`
   from [`@platform/embeddings-client-nest`](../../../platform/embeddings/client-nest). Messages are
   embedded without an instruction; every query uses this one.
2. `searchMessages(db, { vector, model, context })` returns the closest messages by cosine
   similarity (an HNSW index over `halfvec(1024)`), with their channel names and authors. Only
   vectors from the query's `model` are compared. With `context`, each hit also has up to that many
   messages from just `before` and `after` it in the same channel or thread.

```ts
const query = await embeddings.embedQuery(text, {
  instruction: INSIGHTS_QUERY_INSTRUCTION,
});
const hits = await searchMessages(db, {
  vector: query.vector,
  model: query.model,
  limit: 20,
  context: 3,
});
```

Every message comes with `text`, its content for people to read: mentions as names and custom
emoji as `:name:` (the `embed_text` it was embedded from, or for messages that weren't embedded,
the content run through the scraper's `normalizeContent` with the stored member and channel names).
`url` links to the message in Discord.

`listIndexedChannels(db)` lists the channels and forums being indexed, which `channelIds` can narrow
a search to. Every stored message is searchable, including those of channels taken off the
whitelist (until they're purged).

## Commands

```sh
nx test insights-search
nx search insights-discord-bot "<query>" --context=2   # try it from the command line
```
