# embeddings-client-nest

Embeds text on the [embeddings worker](../worker) from other NestJS apps: as
[BullMQ flows](https://docs.bullmq.io/guide/flows) for indexing, where a job in your app's own queue
(the parent) runs once the vectors are ready, or with `embed()`/`embedQuery()` for a search that
waits for its vector.

## Setup

The client reuses your app's `BullRootModule` for its Redis connection, so register that first.
Flows only work when every queue in them is on the same Redis.

```ts
@Module({
  imports: [
    BullRootModule.forRootAsync({ ... }),
    EmbeddingsClientModule.forRoot(),
  ],
})
export class AppModule {}
```

## Indexing

Embed up to `MAX_EMBEDDING_INPUTS` (128) texts per flow, without an `instruction`. Inputs can't be
empty or only whitespace, so filter those out first.

```ts
await this.embeddings.addFlow({
  idempotencyKey: `messages-${batchId}`,
  request: { inputs: messages.map((message) => message.content) },
  parent: {
    queueConfig: MY_QUEUE_CONFIG,
    queueKey: 'storeEmbeddings',
    data: { messageIds: messages.map((message) => message.id) },
  },
});
```

Read the vectors in the parent's processor. They come back decoded, in input order, L2-normalized,
so cosine similarity is a dot product:

```ts
override async process(job: MyQueueJob<'storeEmbeddings'>) {
  const { model, embeddings } = await this.embeddings.getResult(job);
  // embeddings[i]: { vector: number[], tokens, truncated }
}
```

Store `model` with the vectors: vectors from different models can't be compared, so a new value
means the index needs embedding again.

`idempotencyKey`, `jobOptions` (`attempts`, `backoff`, `priority`, `onFailure`, ...) and `child()` for
custom flows work as in the [transcription client](../../transcription/client-nest/README.md).
A failed embedding with `onFailure: 'run-parent'` makes `getResult` throw `EmbeddingFailedError`.

## Searching

```ts
const { vector, model } = await this.embeddings.embedQuery(searchText, {
  instruction: 'Given a search query, retrieve Discord messages relevant to it',
});
```

Use one `instruction` for every query against an index; it tells the model what the query is for.
If the index was built with `dimensions`, pass the same `dimensions` here.

Queries run ahead of queued indexing jobs and aren't retried. If there's no result within
`timeoutMs` (default 10s), counting from the call, so a slow Redis counts too, `embed()` throws
`EmbeddingTimeoutError` and removes the job if it hadn't started. A failed job throws
`EmbeddingRequestError`.

`decodeVector` and `decodeEmbeddingResult` are exported for results read some other way.
