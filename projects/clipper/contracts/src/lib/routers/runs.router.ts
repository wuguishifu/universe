import { z } from 'zod';

import { oc } from '../contract';
import { runOptionsSchema } from '../options';
import { clipJobSchema, clipJobStateSchema, runSchema } from '../runs';

const runParams = z.object({ runId: z.string().min(1) });
const queuedSchema = z.object({
  /** Clip jobs added to the queue by this request. */
  queued: z.number(),
  /** Clips that were already in the run (each clip is analyzed once per run). */
  alreadyInRun: z.number(),
});

/**
 * Runs are made by the pipeline (its 'auto' runs) and by rerunning a run's clips with other
 * options. Every route needs the API token.
 */
export const runsRouter = oc.prefix('/runs').router({
  rerun: oc
    .route({
      method: 'POST',
      path: '/{runId}/rerun',
      successStatus: 201,
      description: "Start a new run on a run's clips, with different options.",
    })
    .input(
      z.object({
        params: runParams,
        body: z.object({
          options: runOptionsSchema.optional(),
          label: z.string().trim().min(1).max(200).optional(),
        }),
      }),
    )
    .output(queuedSchema.extend({ runId: z.string() }))
    .errors({ NOT_FOUND: {} }),
  get: oc
    .route({
      method: 'GET',
      path: '/{runId}',
      description: 'A run, with how many of its clips are in each state.',
    })
    .input(z.object({ params: runParams }))
    .output(runSchema)
    .errors({ NOT_FOUND: {} }),
  clipJobs: oc
    .route({
      method: 'GET',
      path: '/{runId}/clip-jobs',
      description:
        "A page of a run's clip jobs, with their clips and results. Pass the cursor back for the next.",
    })
    .input(
      z.object({
        params: runParams,
        query: z.object({
          state: clipJobStateSchema.optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(500).default(100),
        }),
      }),
    )
    .output(
      z.object({
        clipJobs: clipJobSchema.array(),
        /** Null on the last page. */
        cursor: z.string().nullable(),
      }),
    )
    .errors({ NOT_FOUND: {} }),
  cancel: oc
    .route({
      method: 'POST',
      path: '/{runId}/cancel',
      description:
        "Stop a run: clips that haven't started are skipped. Clips being analyzed finish.",
    })
    .input(z.object({ params: runParams }))
    .output(z.object({ cancelledJobs: z.number() }))
    .errors({ NOT_FOUND: {} }),
});
