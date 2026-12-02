import z from 'zod';

import {
  MAX_EMBEDDING_INPUT_LENGTH,
  MAX_EMBEDDING_INPUTS,
  MAX_INSTRUCTION_LENGTH,
} from './constants';

export const embeddingRequestSchema = z.object({
  /** Embedded in the same order. Callers filter out messages with no text first. */
  inputs: z
    .array(
      z
        .string()
        .max(MAX_EMBEDDING_INPUT_LENGTH)
        .refine((input) => input.trim().length > 0, {
          message: 'Inputs must have text other than whitespace',
        }),
    )
    .min(1)
    .max(MAX_EMBEDDING_INPUTS),
  /**
   * Set for search queries, not for the documents being searched: the task the query is for, e.g.
   * "Given a search query, retrieve Discord messages relevant to it". The worker wraps each input
   * in the model's query template with it. Use the same one for every query against an index.
   */
  instruction: z.string().min(1).max(MAX_INSTRUCTION_LENGTH).optional(),
  /**
   * Shorter vectors: the first `dimensions` values, renormalized (the model is trained so these
   * still work). Defaults to the model's full size. Queries and documents in one index must match.
   */
  dimensions: z.number().int().min(1).optional(),
});
export type EmbeddingRequest = z.infer<typeof embeddingRequestSchema>;

export const embeddingSchema = z.object({
  /** Base64 of the L2-normalized vector as little-endian float32. Read it with `decodeVector`. */
  vector: z.string(),
  /** Tokens the model read, including the instruction's. */
  tokens: z.number().int(),
  /** The input was longer than the worker's token limit, so only its start was embedded. */
  truncated: z.boolean(),
});
export type Embedding = z.infer<typeof embeddingSchema>;

export const embeddingResultSchema = z.object({
  /**
   * The model and its version. Vectors from different models can't be compared, so store it with
   * them: a change means the index needs embedding again.
   */
  model: z.string(),
  dimensions: z.number().int(),
  /** In the same order as the request's `inputs`. */
  embeddings: z.array(embeddingSchema),
  analytics: z.object({
    waitTimeMs: z.number(),
    embedProcessingTimeMs: z.number(),
    totalTokens: z.number().int(),
  }),
});
export type EmbeddingResult = z.infer<typeof embeddingResultSchema>;
