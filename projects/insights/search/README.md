# insights-search

Semantic search over the messages in the `insights` schema, which
[insights-discord-bot](../discord-bot) fills.

## How it works

1. Embed the query with `EmbeddingsClient.embedQuery(query, { instruction: INSIGHTS_QUERY_INSTRUCTION })`
   from [`@platform/embeddings-client-nest`](../../../platform/embeddings/client-nest). Messages are
   embedded without an instruction; every query uses this one.
2. `searchMessages(db, { vector, model })` returns the closest messages by cosine similarity (an
   HNSW index over `halfvec(1024)`), with their channel names and authors. Only vectors from the
   query's `model` are compared.

```ts
const query = await embeddings.embedQuery(text, {
  instruction: INSIGHTS_QUERY_INSTRUCTION,
});
const hits = await searchMessages(db, {
  vector: query.vector,
  model: query.model,
  limit: 20,
});
```

Every stored message is searchable, including those of channels taken off the whitelist (until
they're purged).

## Commands

```sh
nx test insights-search
nx search insights-discord-bot "<query>"   # try it from the command line
```
