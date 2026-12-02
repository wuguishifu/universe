import z from 'zod';

import {
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';

export const environmentSchema = z.object({
  redisUrl: z.string().min(1),

  /** The `embedder` command from platform/embeddings/embedder. */
  embedderPath: z.string().min(1),
  /** A local copy of the MLX Qwen3-Embedding model it runs. */
  embeddingModelDir: z.string().min(1),
  /**
   * The model's name and version, which results report (e.g. `Qwen3-Embedding-0.6B-8bit@407ad23`).
   * Consumers compare it to what they stored, so change it whenever the model files change.
   */
  embeddingModel: z.string().min(1),
  /** Longer inputs are truncated to this many tokens. */
  embeddingMaxTokens: z.coerce.number().int().min(16).default(8192),
  /** Most tokens in one forward pass once padded: higher is faster up to a point, but holds more memory. */
  embeddingBatchTokens: z.coerce.number().int().min(16).default(8192),
});

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
