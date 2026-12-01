import { z } from 'zod';

export const errorSchema = z.object({ message: z.string() });

/** BullMQ's job states, plus `unknown` for one it no longer has. */
export const jobStateSchema = z.enum([
  'waiting',
  'waiting-children',
  'prioritized',
  'delayed',
  'active',
  'completed',
  'failed',
  'unknown',
]);
export type JobState = z.infer<typeof jobStateSchema>;

/** A job's state for the API: what Bull Board shows, minus the internals. */
export const jobStatusSchema = <D extends z.ZodType, R extends z.ZodType>(
  data: D,
  result: R,
) =>
  z.object({
    id: z.string().optional(),
    state: jobStateSchema,
    data,
    /** Whatever the processor last reported. */
    progress: z.unknown(),
    /** Once it's completed. */
    result: result.nullable(),
    failedReason: z.string().nullable(),
    attemptsMade: z.number(),
    /** Epoch milliseconds. */
    createdAt: z.number(),
    startedAt: z.number().nullable(),
    finishedAt: z.number().nullable(),
  });
