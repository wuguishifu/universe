import { z } from 'zod';

import {
  baseEnvironmentSchema,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';

export type EnvironmentSchema = z.infer<typeof environmentSchema>;
export const environmentSchema = baseEnvironmentSchema.extend({
  redisUrl: z.string().min(1),

  analyticsServiceBaseUrl: z.string().min(1),
  analyticsServiceApiToken: z.string().min(1),

  /** The insights bot's own application, with the Message Content and Server Members intents. */
  discordToken: z.string().min(1),

  universeDbConnectionString: z.string().min(1),

  /**
   * The embeddings worker's EMBEDDING_MODEL. Stored vectors are tagged with it, and a result from
   * any other model is refused, so vectors from two models never end up compared.
   */
  embeddingModel: z.string().min(1),
  /** How often the sweep looks for messages without an up-to-date embedding. */
  sweepIntervalMs: z.coerce.number().int().positive().default(30_000),
  /**
   * Most embedding batches (of up to 128 messages) waiting at once, so a backlog doesn't crowd
   * other apps out of the embeddings worker's queue.
   */
  sweepMaxInFlight: z.coerce.number().int().positive().default(8),
  /** How often the windower redoes the windows of conversations whose messages changed. */
  windowerIntervalMs: z.coerce.number().int().positive().default(10_000),
  /** A queued batch that hasn't finished in this long is assumed lost, and queued again. */
  embedLeaseMs: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * 60_000),
});

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
