import { z } from 'zod';

import { c } from '../contract';
import {
  clipStatusSchema,
  createClipSchema,
  pipelineStageSchema,
} from '../pipeline';

const errorSchema = z.object({ message: z.string() });
const clipParams = z.object({ clipId: z.string().min(1) });

/**
 * The pipeline: create a clip and upload its original, then process it, then follow it with get
 * until its stage is final.
 */
export const clipsRouter = c.router(
  {
    create: {
      method: 'POST',
      path: '',
      description:
        "A clip for a recording, with a presigned PUT URL for its original. The same file again finds the clip it made; there's no URL once its original is uploaded. Safe to retry, and to call again for a fresh URL.",
      body: createClipSchema,
      responses: {
        200: z.object({
          clipId: z.string(),
          bucket: z.string(),
          key: z.string(),
          /**
           * PUT the original here, with Content-Type RAW.contentType and Content-Length sizeBytes.
           * Missing when it's already uploaded.
           */
          uploadUrl: z.string().optional(),
          expiresInSec: z.number(),
        }),
      },
    },
    process: {
      method: 'POST',
      path: '/:clipId/process',
      description:
        "Send a clip whose original is uploaded through the pipeline: proxy, analyze, cut. Follow it with get. Safe to retry; a clip that's been through with the current options isn't sent again.",
      pathParams: clipParams,
      body: c.noBody(),
      responses: {
        202: z.object({
          clipJobId: z.string(),
          runId: z.string(),
          stage: pipelineStageSchema,
          /** Whether this request started it, rather than finding it already going or done. */
          queued: z.boolean(),
        }),
        404: errorSchema,
        /** Its original isn't uploaded. */
        409: errorSchema,
        /** It's too long to proxy. */
        422: errorSchema,
      },
    },
    get: {
      method: 'GET',
      path: '/:clipId',
      description: 'A clip, with where it is in the pipeline and its cuts.',
      pathParams: clipParams,
      responses: {
        200: clipStatusSchema,
        404: errorSchema,
      },
    },
  },
  { pathPrefix: '/clips' },
);
