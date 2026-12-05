import { z } from 'zod';

import { MAX_CLIPS_PER_REQUEST, PROXY, RAW, sha256Schema } from '../clips';
import { c } from '../contract';
import {
  clipStatusSchema,
  pipelineStageSchema,
  processClipSchema,
} from '../pipeline';

const errorSchema = z.object({ message: z.string() });

export const clipsRouter = c.router(
  {
    uploadUrls: {
      method: 'POST',
      path: '/upload-urls',
      description:
        "Presigned PUT URLs for clips' proxies. Proxies that are already uploaded get none.",
      body: z.object({
        clips: z
          .object({
            sha256: sha256Schema,
            /** The proxy's size. The URL only accepts exactly this many bytes. */
            sizeBytes: z.number().int().positive().max(PROXY.maxBytes),
          })
          .array()
          .min(1)
          .max(MAX_CLIPS_PER_REQUEST),
      }),
      responses: {
        200: z.object({
          bucket: z.string(),
          /** Upload with PUT, Content-Type PROXY.contentType and Content-Length sizeBytes. */
          uploads: z
            .object({
              sha256: z.string(),
              key: z.string(),
              /** Missing when the proxy is already uploaded. */
              uploadUrl: z.string().optional(),
            })
            .array(),
          expiresInSec: z.number(),
        }),
      },
    },
    rawUploadUrl: {
      method: 'POST',
      path: '/raw-upload-url',
      description:
        "A presigned PUT URL for a recording's original, for the pipeline. None if it's already uploaded.",
      body: z.object({
        sha256: sha256Schema,
        /** The original's size. The URL only accepts exactly this many bytes. */
        sizeBytes: z.number().int().positive().max(RAW.maxBytes),
      }),
      responses: {
        200: z.object({
          bucket: z.string(),
          key: z.string(),
          /** Upload with PUT, Content-Type RAW.contentType and Content-Length sizeBytes. */
          uploadUrl: z.string().optional(),
          expiresInSec: z.number(),
        }),
      },
    },
    process: {
      method: 'POST',
      path: '/process',
      description:
        "Send an uploaded recording through the pipeline: proxy, analyze, cut. Follow it with get. Safe to retry; a clip that's been through with the current options isn't sent again.",
      body: processClipSchema,
      responses: {
        202: z.object({
          clipJobId: z.string(),
          runId: z.string(),
          stage: pipelineStageSchema,
          /** Whether this request started it, rather than finding it already going or done. */
          queued: z.boolean(),
        }),
        409: errorSchema,
      },
    },
    get: {
      method: 'GET',
      path: '/:sha256',
      description: 'A clip, with where it is in the pipeline and its cuts.',
      pathParams: z.object({ sha256: sha256Schema }),
      responses: {
        200: clipStatusSchema,
        404: errorSchema,
      },
    },
  },
  { pathPrefix: '/clips' },
);
