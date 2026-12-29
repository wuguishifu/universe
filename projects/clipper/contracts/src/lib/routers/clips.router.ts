import { z } from 'zod';

import { oc } from '../contract';
import { signedThumbnailSchema, signThumbnailSchema } from '../originals';
import {
  clipStatusSchema,
  completedProxySchema,
  createClipSchema,
  createdClipSchema,
  aiDisabledClipSchema,
  MAX_RECENT_CLIPS,
  missingPartsSchema,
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
export const clipsRouter = oc.prefix('/clips').router({
  create: oc
    .route({
      method: 'POST',
      path: '/',
      description:
        "A clip for a recording, with its original's multipart upload started unless it's already uploaded. The same file again (the same checksum and size) finds the clip it made, and its upload: safe to retry, and how an upload resumes.",
    })
    .input(z.object({ body: createClipSchema }))
    .output(createdClipSchema)
    .errors({
      /** The API token: clips are made by their owners. */
      FORBIDDEN: {},
    }),
  recent: oc
    .route({
      method: 'GET',
      path: '/recent',
      description:
        "The signed-in user's latest clips, newest first, each as get returns it: what a recorder polls to follow its clips through the pipeline.",
    })
    .input(
      z.object({
        query: z.object({
          limit: z.coerce
            .number()
            .int()
            .min(1)
            .max(MAX_RECENT_CLIPS)
            .default(MAX_RECENT_CLIPS),
        }),
      }),
    )
    .output(clipStatusSchema.array())
    .errors({
      /** The API token: it has no clips of its own. */
      FORBIDDEN: {},
    }),
  parts: oc
    .route({
      method: 'GET',
      path: '/{clipId}/parts',
      description:
        "The parts of the clip's original S3 has. Upload the rest; this is the truth after a restart.",
    })
    .input(z.object({ params: clipParams }))
    .output(uploadPartsSchema)
    .errors({
      NOT_FOUND: {},
      /** There's no upload going; create the clip again to start one. */
      CONFLICT: {},
    }),
  signParts: oc
    .route({
      method: 'POST',
      path: '/{clipId}/parts',
      description:
        "URLs to PUT some of the original's parts to, each signed for that part's size and CRC64-NVME. Ask again for a fresh one when it expires.",
    })
    .input(z.object({ params: clipParams, body: signPartsSchema }))
    .output(signedPartsSchema)
    .errors({
      /** A part number past the last part. */
      BAD_REQUEST: {},
      NOT_FOUND: {},
      CONFLICT: {},
    }),
  complete: oc
    .route({
      method: 'POST',
      path: '/{clipId}/complete',
      description:
        "Finishes the original's upload once S3 has every part, checked against the clip's CRC64-NVME. Safe to retry.",
    })
    .input(z.object({ params: clipParams }))
    .output(createdClipSchema)
    .errors({
      NOT_FOUND: {},
      /** No upload going, or parts missing (`data.missingParts`). */
      CONFLICT: { data: missingPartsSchema.optional() },
      /** The parts don't add up to the clip's checksum; the upload is discarded, so start again. */
      UNPROCESSABLE_CONTENT: {},
    }),
  abort: oc
    .route({
      method: 'POST',
      path: '/{clipId}/abort',
      successStatus: 204,
      description:
        "Discards the original's upload and its parts, if one's going. Creating the clip again starts a new one.",
    })
    .input(z.object({ params: clipParams }))
    .output(z.void())
    .errors({ NOT_FOUND: {} }),
  signThumbnail: oc
    .route({
      method: 'POST',
      path: '/{clipId}/thumbnail',
      description:
        "A URL to PUT a JPEG frame of the original to, for the list of originals. Upload it before completing the original: completing it records the thumbnail if it's there, and never fails without one.",
    })
    .input(z.object({ params: clipParams, body: signThumbnailSchema }))
    .output(signedThumbnailSchema)
    .errors({ NOT_FOUND: {} }),
  proxySpec: oc
    .route({
      method: 'GET',
      path: '/{clipId}/proxy',
      description:
        "How to make the clip's proxy for Gemini, for a recorder that makes its own: upload it before the original, so it's analyzed while the original uploads.",
    })
    .input(z.object({ params: clipParams }))
    .output(proxySpecSchema)
    .errors({
      NOT_FOUND: {},
      /** It's too long for a proxy Gemini can take; upload only the original. */
      UNPROCESSABLE_CONTENT: {},
    }),
  signProxy: oc
    .route({
      method: 'POST',
      path: '/{clipId}/proxy',
      description:
        "A URL to PUT the clip's proxy to, made to the spec GET /:clipId/proxy gave. Then complete it.",
    })
    .input(z.object({ params: clipParams, body: signProxySchema }))
    .output(signedProxySchema)
    .errors({
      NOT_FOUND: {},
      /** Its spec version isn't the current one, or the clip is too long; skip the proxy. */
      UNPROCESSABLE_CONTENT: {},
    }),
  completeProxy: oc
    .route({
      method: 'POST',
      path: '/{clipId}/proxy/complete',
      description:
        "Checks the uploaded proxy against its spec and the clip. If it passes and its owner has AI clips on, the clip's analysis starts; upload and process the original as usual either way. If it fails, it's removed and the pipeline makes its own. Safe to retry.",
    })
    .input(z.object({ params: clipParams }))
    .output(completedProxySchema)
    .errors({
      NOT_FOUND: {},
      /** It failed its checks (`message` says which), or wasn't uploaded: the pipeline makes its own. */
      UNPROCESSABLE_CONTENT: {},
    }),
  process: oc
    .route({
      method: 'POST',
      path: '/{clipId}/process',
      outputStructure: 'detailed',
      description:
        'Send a clip whose original is uploaded through the pipeline: proxy, analyze, cut. Follow it with get. Safe to retry; each clip is only sent once, and one sent before answers with its current stage (202), even a failed one. When its owner has AI clips off, or auto detected it before it was ever sent, nothing is sent (200, `ai_disabled`) and the original stays, to cut by hand.',
    })
    .input(z.object({ params: clipParams }))
    .output(
      z.union([
        z.object({ status: z.literal(200), body: aiDisabledClipSchema }),
        z.object({ status: z.literal(202), body: processingClipSchema }),
      ]),
    )
    .errors({
      NOT_FOUND: {},
      /** Its original isn't uploaded, doesn't match the clip, or was cut by hand. */
      CONFLICT: {},
      /** It's too long to proxy. */
      UNPROCESSABLE_CONTENT: {},
    }),
  get: oc
    .route({
      method: 'GET',
      path: '/{clipId}',
      description: 'A clip, with where it is in the pipeline and its cuts.',
    })
    .input(z.object({ params: clipParams }))
    .output(clipStatusSchema)
    .errors({ NOT_FOUND: {} }),
});
