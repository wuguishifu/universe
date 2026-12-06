import { z } from 'zod';

import { c } from '../contract';
import { runOptionsSchema } from '../options';
import { clipJobSchema, clipJobStateSchema, runSchema } from '../runs';

const errorSchema = z.object({ message: z.string() });
const runParams = z.object({ runId: z.string().min(1) });
const queuedSchema = z.object({
  /** Clip jobs added to the queue by this request. */
  queued: z.number(),
  /** Clips that were already in the run (each clip is analyzed once per run). */
  alreadyInRun: z.number(),
});

/**
 * Runs are made by the pipeline (its 'auto' runs) and by rerunning a run's clips with other
 * options, and read here or from Convex (api.clipper.runs, api.clipper.clipJobs).
 */
export const runsRouter = c.router(
  {
    rerun: {
      method: 'POST',
      path: '/:runId/rerun',
      description: "Start a new run on a run's clips, with different options.",
      pathParams: runParams,
      body: z.object({
        options: runOptionsSchema.optional(),
        label: z.string().trim().min(1).max(200).optional(),
      }),
      responses: {
        201: queuedSchema.extend({ runId: z.string() }),
        404: errorSchema,
      },
    },
    get: {
      method: 'GET',
      path: '/:runId',
      description: 'A run, with how many of its clips are in each state.',
      pathParams: runParams,
      responses: {
        200: runSchema,
        404: errorSchema,
      },
    },
    clipJobs: {
      method: 'GET',
      path: '/:runId/clip-jobs',
      description:
        "A page of a run's clip jobs, with their clips and results. Pass the cursor back for the next.",
      pathParams: runParams,
      query: z.object({
        state: clipJobStateSchema.optional(),
        cursor: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      }),
      responses: {
        200: z.object({
          clipJobs: clipJobSchema.array(),
          /** Null on the last page. */
          cursor: z.string().nullable(),
        }),
        404: errorSchema,
      },
    },
    cancel: {
      method: 'POST',
      path: '/:runId/cancel',
      description:
        "Stop a run: clips that haven't started are skipped. Clips being analyzed finish.",
      pathParams: runParams,
      body: c.noBody(),
      responses: {
        200: z.object({ cancelledJobs: z.number() }),
        404: errorSchema,
      },
    },
  },
  { pathPrefix: '/runs' },
);
