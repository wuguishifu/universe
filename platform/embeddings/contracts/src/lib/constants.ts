// No imports, so scripts can import this file directly (Node strips the types).

/** The embeddings worker's Bull prefix. */
export const EMBEDDINGS_QUEUE_PREFIX = 'embeddings-worker-queue';
/** The `text` role's queue. */
export const EMBEDDINGS_QUEUE_NAME = 'embeddings-queue';
/** The `image` role's queue. */
export const EMBEDDINGS_IMAGE_QUEUE_NAME = 'embeddings-image-queue';
export const EMBED_JOB_NAME = 'embed';

/**
 * Most inputs in one job. The worker runs one job at a time, so this also bounds how long a query
 * waits behind an indexing job. Chunk bigger sets into several jobs. Images take far longer than
 * text (around half a second each), so image indexing should use much smaller jobs than this.
 */
export const MAX_EMBEDDING_INPUTS = 128;
/**
 * Longest input, in characters, to keep jobs small in Redis. Inputs are also truncated to the
 * worker's token limit (`truncated` in the result), which is usually reached first.
 */
export const MAX_EMBEDDING_INPUT_LENGTH = 65_536;
export const MAX_INSTRUCTION_LENGTH = 1000;

/**
 * Priority of jobs added through flows (indexing). Jobs without a priority, like `embed()`'s
 * queries, are taken before any prioritized job, so a search doesn't wait behind a backlog.
 */
export const INDEXING_JOB_PRIORITY = 10;
