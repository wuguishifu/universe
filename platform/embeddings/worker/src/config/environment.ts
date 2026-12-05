import z from 'zod';

import { tmpdir } from 'os';
import path from 'path';

import {
  createEnvironmentService,
  LocalEnvironmentModule,
  readEnvironment,
} from '@libs/nest-core';
import { s3EnvAdapter } from '@libs/nest-s3';
import { EMBEDDING_ROLES } from '@platform/embeddings-contracts';

const roleSchema = z.object({
  /**
   * Which queue this deployment takes jobs from, and what its model must embed: `text`, or `image`
   * (images, and the text queries that search them). One model per deployment, so each role is its
   * own deployment.
   */
  embeddingsRole: z.enum(EMBEDDING_ROLES).default('text'),
});

/**
 * The role, read before Nest starts: it decides which queue's processor is registered, and
 * decorators can't wait for the EnvironmentService.
 */
export function readRole() {
  return readEnvironment(roleSchema).embeddingsRole;
}

export const environmentSchema = roleSchema
  .extend({
    redisUrl: z.string().min(1),

    /** The `embedder` command from platform/embeddings/embedder. */
    embedderPath: z.string().min(1),
    /** A local copy of the model it runs (MLX Qwen3-Embedding, or Qwen3-VL-Embedding for images). */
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
    /** A guideline for the embedder's MLX memory use, in MB; unset for none. */
    embedderMemoryLimitMb: z.coerce.number().int().positive().optional(),

    /**
     * `image` role: images are scaled down to about this many pixels (1024 per visual token). The
     * vectors depend on it, so it's reported as part of `model`.
     */
    embeddingImageMaxPixels: z.coerce
      .number()
      .int()
      .min(4 * 1024)
      .default(512 * 1024),
    /** `image` role: bigger S3 objects fail as `too_large` rather than being downloaded. */
    embeddingImageMaxBytes: z.coerce
      .number()
      .int()
      .positive()
      .default(20 * 1024 * 1024),
    /** `image` role: each job downloads its images into a dir here, deleted when it ends. */
    embeddingImageWorkDir: z
      .string()
      .default(path.join(tmpdir(), 'embeddings-worker')),

    // MARK: s3 vars
    /** `image` role only: read access to the buckets images are embedded from. */
    s3Endpoint: z.string().optional(),
    s3Region: z.string().optional(),
    s3AccessKeyId: z.string().optional(),
    s3SecretAccessKey: z.string().optional(),
    s3ForcePathStyle: z.stringbool().optional(),
  })
  .refine(
    (env) =>
      env.embeddingsRole !== 'image' ||
      (env.s3Endpoint && env.s3AccessKeyId && env.s3SecretAccessKey),
    {
      message:
        'The image role reads images from S3: set S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY',
    },
  )
  .transform(s3EnvAdapter);

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
