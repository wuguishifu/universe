# embeddings-client-nest

Embeds text and images on the [embeddings workers](../worker) from other NestJS apps: as
[BullMQ flows](https://docs.bullmq.io/guide/flows) for indexing, where a job in your app's own queue
(the parent) runs once the vectors are ready, or with `embed()`/`embedQuery()` for a search that
waits for its vector.

Every call takes a `role`, the worker deployment that embeds it: `'text'` (the default) for text
indexes, or `'image'` for images and the text queries that search them. Their vectors are in
different spaces, so an index uses one role for both its documents and its queries.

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

Embed up to `MAX_EMBEDDING_INPUTS` (128) inputs per flow, without an `instruction`. Each input is
`{ type: 'text', content }` (`textInput(content)` builds one), or with `role: 'image'`
`{ type: 'image', content: { bucket, key } }`, an image the image worker reads from S3 with its own
credentials. Text can't be empty or only whitespace, so filter that out first. Images take about
half a second each and a running job can't be interrupted by a query, so keep image flows small
(around 8).

```ts
await this.embeddings.addFlow({
  idempotencyKey: `messages-${batchId}`,
  request: { inputs: messages.map((message) => textInput(message.content)) },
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
  const { model, embeddings } = await this.embeddings.getResult(job); // { role } if not text
  // embeddings[i]: { vector: number[], tokens, truncated }, or for an image that can't be
  // embedded { error: { code: 'not_found' | 'too_large' | 'decode_failed', message } }
}
```

`isEmbeddingFailure(embeddings[i])` tells the two apart. A failed input won't work on a retry, so
record it; anything that might (S3 or the worker being down) fails the whole job instead.

Store `model` with the vectors: vectors from different models can't be compared, so a new value
means the index needs embedding again. The image worker's includes the size it scales images to
(`…#px524288`), which changes its vectors too.

`idempotencyKey`, `jobOptions` (`attempts`, `backoff`, `priority`, `onFailure`, ...), `step()` for
pipes and `child()` for custom flows work as in the [transcription client](../../transcription/client-nest/README.md).
A failed embedding with `onFailure: 'run-parent'` makes `getResult` throw `EmbeddingFailedError`.

## Searching

```ts
const { vector, model } = await this.embeddings.embedQuery(searchText, {
  instruction: 'Given a search query, retrieve Discord messages relevant to it',
});
// Searching images: the same, with the image worker.
await this.embeddings.embedQuery('a cat', {
  instruction: 'Retrieve images that match the description',
  role: 'image',
});
```

Use one `instruction` for every query against an index; it tells the model what the query is for.
If the index was built with `dimensions`, pass the same `dimensions` here.

Queries run ahead of queued indexing jobs and aren't retried. If there's no result within
`timeoutMs` (default 10s), counting from the call, so a slow Redis counts too, `embed()` throws
`EmbeddingTimeoutError` and removes the job if it hadn't started. A failed job throws
`EmbeddingRequestError`.

`decodeVector` and `decodeEmbeddingResult` are exported for results read some other way.
