import { z } from 'zod';

import { c } from '../contract';
import { signedThumbnailSchema, signThumbnailSchema } from '../originals';
import {
  clipStatusSchema,
  completedProxySchema,
  createClipSchema,
  createdClipSchema,
  errorSchema,
  aiDisabledClipSchema,
  MAX_RECENT_CLIPS,
  processingClipSchema,
  proxySpecSchema,
  signedPartsSchema,
  signedProxySchema,
  signPartsSchema,
  signProxySchema,
  uploadPartsSchema,
} from '../pipeline';

const clipParams = z.object({ clipId: z.string().min(1) });

/**
 * The pipeline: create a clip, upload its original in parts and complete it, then process it and
 * follow it with get (or recent) until its stage is final. Each route takes API_TOKEN or a
 * signed-in user with a `clipper` grant, who only sees their own clips. Only a user can create
 * clips, since every clip has an owner.
 */
export const clipsRouter = c.router(
  {
    create: {
      method: 'POST',
      path: '',
      description:
        "A clip for a recording, with its original's multipart upload started unless it's already uploaded. The same file again (the same checksum and size) finds the clip it made, and its upload: safe to retry, and how an upload resumes.",
      body: createClipSchema,
      responses: {
        200: createdClipSchema,
        /** The API token: clips are made by their owners. */
        403: errorSchema,
      },
    },
    recent: {
      method: 'GET',
      path: '/recent',
      description:
        "The signed-in user's latest clips, newest first, each as get returns it: what a recorder polls to follow its clips through the pipeline.",
      query: z.object({
        limit: z.coerce
          .number()
          .int()
          .min(1)
          .max(MAX_RECENT_CLIPS)
          .default(MAX_RECENT_CLIPS),
      }),
      responses: {
        200: clipStatusSchema.array(),
        /** The API token: it has no clips of its own. */
        403: errorSchema,
      },
    },
    parts: {
      method: 'GET',
      path: '/:clipId/parts',
      description:
        "The parts of the clip's original S3 has. Upload the rest; this is the truth after a restart.",
      pathParams: clipParams,
      responses: {
        200: uploadPartsSchema,
        404: errorSchema,
        /** There's no upload going; create the clip again to start one. */
        409: errorSchema,
      },
    },
    signParts: {
      method: 'POST',
      path: '/:clipId/parts',
      description:
        "URLs to PUT some of the original's parts to, each signed for that part's size and CRC64-NVME. Ask again for a fresh one when it expires.",
      pathParams: clipParams,
      body: signPartsSchema,
      responses: {
        200: signedPartsSchema,
        /** A part number past the last part. */
        400: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
    },
    complete: {
      method: 'POST',
      path: '/:clipId/complete',
      description:
        "Finishes the original's upload once S3 has every part, checked against the clip's CRC64-NVME. Safe to retry.",
      pathParams: clipParams,
      body: c.noBody(),
      responses: {
        200: createdClipSchema,
        404: errorSchema,
        /** No upload going, or parts missing (`missingParts`). */
        409: errorSchema,
        /** The parts don't add up to the clip's checksum; the upload is discarded, so start again. */
        422: errorSchema,
      },
    },
    abort: {
      method: 'POST',
      path: '/:clipId/abort',
      description:
        "Discards the original's upload and its parts, if one's going. Creating the clip again starts a new one.",
      pathParams: clipParams,
      body: c.noBody(),
      responses: { 204: c.noBody(), 404: errorSchema },
    },
    signThumbnail: {
      method: 'POST',
      path: '/:clipId/thumbnail',
      description:
        "A URL to PUT a JPEG frame of the original to, for the list of originals. Upload it before completing the original: completing it records the thumbnail if it's there, and never fails without one.",
      pathParams: clipParams,
      body: signThumbnailSchema,
      responses: { 200: signedThumbnailSchema, 404: errorSchema },
    },
    proxySpec: {
      method: 'GET',
      path: '/:clipId/proxy',
      description:
        "How to make the clip's proxy for Gemini, for a recorder that makes its own: upload it before the original, so it's analyzed while the original uploads.",
      pathParams: clipParams,
      responses: {
        200: proxySpecSchema,
        404: errorSchema,
        /** It's too long for a proxy Gemini can take; upload only the original. */
        422: errorSchema,
      },
    },
    signProxy: {
      method: 'POST',
      path: '/:clipId/proxy',
      description:
        "A URL to PUT the clip's proxy to, made to the spec GET /:clipId/proxy gave. Then complete it.",
      pathParams: clipParams,
      body: signProxySchema,
      responses: {
        200: signedProxySchema,
        404: errorSchema,
        /** Its spec version isn't the current one, or the clip is too long; skip the proxy. */
        422: errorSchema,
      },
    },
    completeProxy: {
      method: 'POST',
      path: '/:clipId/proxy/complete',
      description:
        "Checks the uploaded proxy against its spec and the clip. If it passes and its owner has AI clips on, the clip's analysis starts; upload and process the original as usual either way. If it fails, it's removed and the pipeline makes its own. Safe to retry.",
      pathParams: clipParams,
      body: c.noBody(),
      responses: {
        200: completedProxySchema,
        404: errorSchema,
        /** It failed its checks (`message` says which), or wasn't uploaded: the pipeline makes its own. */
        422: errorSchema,
      },
    },
    process: {
      method: 'POST',
      path: '/:clipId/process',
      description:
        "Send a clip whose original is uploaded through the pipeline: proxy, analyze, cut. Follow it with get. Safe to retry; a clip that's been through with the current options isn't sent again. When its owner has AI clips off, nothing is sent (200, `ai_disabled`) and the original stays, to cut by hand.",
      pathParams: clipParams,
      body: c.noBody(),
      responses: {
        200: aiDisabledClipSchema,
        202: processingClipSchema,
        404: errorSchema,
        /** Its original isn't uploaded, doesn't match the clip, or was cut by hand. */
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
