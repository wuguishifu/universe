# insights-search

Semantic search over the messages, and windows of conversation, in the `insights` schema, which
[insights-discord-bot](../discord-bot) fills. janktm-service serves it to janktm-web.

## How it works

1. Embed the query with `EmbeddingsClient.embedQuery` from
   [`@platform/embeddings-client-nest`](../../../platform/embeddings/client-nest): once with
   `INSIGHTS_QUERY_INSTRUCTION`, and, for the `windows` and `fused` modes (`needsWindowVector`),
   once more with `INSIGHTS_WINDOW_QUERY_INSTRUCTION`. Messages and windows are embedded without
   an instruction; every query uses these.
2. `searchMessages(db, { mode, vector, windowVector, model, context })` returns hits, best first.
   Only vectors from the query's `model` are compared (HNSW indexes over `halfvec(1024)`).
   - `messages`: the closest messages. With `context`, each hit also has up to that many messages
     from just `before` and `after` it in the same channel or thread.
   - `windows`: the closest windows, with overlapping ones merged into one span. The hit is the
     span's message closest to the message query, and `before`/`after` are the rest of the span.
   - `fused` (the default): the top 2 × `limit` of both, merged by reciprocal rank fusion
     ([`fusion.ts`](src/lib/fusion.ts)), so exact one-line matches and whole exchanges both rank.
     A message inside a matched window joins it instead of showing twice.

   Each hit says what found it in `matchedBy`: `message`, `window` or `both`.

```ts
const mode = 'fused';
const [query, windowQuery] = await Promise.all([
  embeddings.embedQuery(text, { instruction: INSIGHTS_QUERY_INSTRUCTION }),
  needsWindowVector(mode)
    ? embeddings.embedQuery(text, {
        instruction: INSIGHTS_WINDOW_QUERY_INSTRUCTION,
      })
    : undefined,
]);
const hits = await searchMessages(db, {
  mode,
  vector: query.vector,
  windowVector: windowQuery?.vector,
  model: query.model,
  limit: 20,
  context: 3,
});
```

Every message comes with `text`, its content for people to read: mentions as names and custom
emoji as `:name:` (the `embed_text` it was embedded from, or for messages that weren't embedded,
the content run through the scraper's `normalizeContent` with the stored member and channel names).
`url` links to the message in Discord. A reply has `replyTo`: the replied-to message's author and
the start of its text, as the windows quote it.

`listIndexedChannels(db)` lists the channels and forums being indexed, which `channelIds` can narrow
a search to. Every stored message is searchable, including those of channels taken off the
whitelist (until they're purged).

## Commands

```sh
nx test insights-search
nx search insights-discord-bot "<query>" --mode=windows   # try it from the command line
```
