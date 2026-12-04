import z from 'zod';

import {
  MAX_EMBEDDING_INPUT_LENGTH,
  MAX_EMBEDDING_INPUTS,
  MAX_INSTRUCTION_LENGTH,
} from './constants';

/**
 * What an embeddings worker deployment does, and so which queue it takes jobs from. A `text` worker
 * embeds text. An `image` worker runs a model that puts images and text in one space: it embeds
 * images, and the text queries that search them. The two spaces can't be compared, so each index
 * uses one role for both its documents and its queries.
 */
export const EMBEDDING_ROLES = ['text', 'image'] as const;
export type EmbeddingRole = (typeof EMBEDDING_ROLES)[number];

export const embeddingTextInputSchema = z.object({
  type: z.literal('text'),
  content: z
    .string()
    .max(MAX_EMBEDDING_INPUT_LENGTH)
    .refine((input) => input.trim().length > 0, {
      message: 'Text inputs must have text other than whitespace',
    }),
});
export type EmbeddingTextInput = z.infer<typeof embeddingTextInputSchema>;

/** An image in S3, which the `image` worker reads with its own credentials. */
export const embeddingImageInputSchema = z.object({
  type: z.literal('image'),
  content: z.object({
    bucket: z.string().min(1),
    key: z.string().min(1),
  }),
});
export type EmbeddingImageInput = z.infer<typeof embeddingImageInputSchema>;

export const embeddingInputSchema = z.discriminatedUnion('type', [
  embeddingTextInputSchema,
  embeddingImageInputSchema,
]);
export type EmbeddingInput = z.infer<typeof embeddingInputSchema>;

export const embeddingRequestSchema = z.object({
  /** Embedded in the same order. Callers filter out messages with no text first. */
  inputs: z.array(embeddingInputSchema).min(1).max(MAX_EMBEDDING_INPUTS),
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

/** One text input, e.g. for `inputs: messages.map((m) => textInput(m.content))`. */
export function textInput(content: string): EmbeddingTextInput {
  return { type: 'text', content };
}

export const embeddingSchema = z.object({
  /** Base64 of the L2-normalized vector as little-endian float32. Read it with `decodeVector`. */
  vector: z.string(),
  /** Tokens the model read, including the instruction's (and an image's visual tokens). */
  tokens: z.number().int(),
  /** The input was longer than the worker's token limit, so only its start was embedded. */
  truncated: z.boolean(),
});
export type Embedding = z.infer<typeof embeddingSchema>;

/**
 * Why one input has no vector. Each is permanent for that input, so retrying it won't help:
 * - `not_found`: there's no such S3 object.
 * - `too_large`: the object is bigger than the worker will read, or has more pixels than it will
 *   decode.
 * - `decode_failed`: it isn't an image the worker can read.
 *
 * Anything that might work next time (S3 or the model being down) fails the whole job instead.
 */
export const EMBEDDING_FAILURE_CODES = [
  'not_found',
  'too_large',
  'decode_failed',
] as const;
export type EmbeddingFailureCode = (typeof EMBEDDING_FAILURE_CODES)[number];

export const embeddingFailureSchema = z.object({
  error: z.object({
    code: z.enum(EMBEDDING_FAILURE_CODES),
    message: z.string(),
  }),
});
export type EmbeddingFailure = z.infer<typeof embeddingFailureSchema>;

export function isEmbeddingFailure<T extends object>(
  embedding: T | EmbeddingFailure,
): embedding is EmbeddingFailure {
  return 'error' in embedding;
}

export const embeddingResultSchema = z.object({
  /**
   * The model and its version. Vectors from different models can't be compared, so store it with
   * them: a change means the index needs embedding again. An `image` worker adds the pixel limit
   * it scales images to (`…#px524288`), since that changes the vectors too.
   */
  model: z.string(),
  dimensions: z.number().int(),
  /** In the same order as the request's `inputs`. Only image inputs can fail on their own. */
  embeddings: z.array(z.union([embeddingSchema, embeddingFailureSchema])),
  analytics: z.object({
    waitTimeMs: z.number(),
    embedProcessingTimeMs: z.number(),
    totalTokens: z.number().int(),
  }),
});
export type EmbeddingResult = z.infer<typeof embeddingResultSchema>;
