import { z } from 'zod';

import {
  abortUploadBodySchema,
  albumErrorSchema,
  MAX_UPLOAD_STATUS_IDS,
  signedPartsSchema,
  signPartsBodySchema,
  startedUploadSchema,
  startUploadBodySchema,
  uploadStatusSchema,
} from '../album';
import { c } from '../contract';

/**
 * Uploads into an album, or only the caller's library, for a signed-in user. Bytes go from the browser
 * straight to the S3 store's incoming bucket on presigned URLs, which these routes sign:
 * 1. `start` a file: a single PUT's URL, or the URL that creates a multipart upload, whose parts
 *    `signParts` signs a few at a time. Every PUT is signed with the CRC64NVME of what it sends. A
 *    single PUT's file that the album or the caller already has is done at once, with nothing to
 *    send.
 * 2. `complete` it once every byte is up (or `abort` it).
 * 3. The service checks it, makes it an item (in the album, if any) and processes it; `statuses` follows it.
 * Only the uploader can see or touch an upload. Unprefixed: an app mounts it (at `/uploads`).
 */
export const uploadsRoutes = c.router({
  start: {
    method: 'POST',
    path: '',
    description:
      "Starts uploading a file, into an album if it has one. Call it as the file's turn comes: its URL lasts an hour.",
    body: startUploadBodySchema,
    responses: {
      201: startedUploadSchema,
      400: albumErrorSchema,
      404: albumErrorSchema,
      413: albumErrorSchema,
      429: albumErrorSchema,
    },
  },
  signParts: {
    method: 'POST',
    path: '/:uploadId/parts',
    description:
      "URLs for some of a multipart upload's parts, and the one that completes it. Ask for none to get a fresh completion URL.",
    pathParams: z.object({ uploadId: z.string() }),
    body: signPartsBodySchema,
    responses: {
      200: signedPartsSchema,
      400: albumErrorSchema,
      404: albumErrorSchema,
      409: albumErrorSchema,
    },
  },
  complete: {
    method: 'POST',
    path: '/:uploadId/complete',
    description:
      'Says a file is all up. Calling it again once it has worked does nothing.',
    pathParams: z.object({ uploadId: z.string() }),
    body: c.noBody(),
    responses: {
      204: c.noBody(),
      404: albumErrorSchema,
      409: albumErrorSchema,
    },
  },
  abort: {
    method: 'POST',
    path: '/:uploadId/abort',
    description:
      'Gives up on an upload. For a multipart upload, returns the URL that aborts it in S3, for the browser to DELETE.',
    pathParams: z.object({ uploadId: z.string() }),
    body: abortUploadBodySchema,
    responses: {
      200: z.object({ abortUrl: z.string().nullable() }),
      404: albumErrorSchema,
    },
  },
  statuses: {
    method: 'POST',
    path: '/statuses',
    description:
      "Where the caller's uploads are. Others' uploads, and IDs that aren't uploads, are left out.",
    body: z.object({
      uploadIds: z.array(z.string()).max(MAX_UPLOAD_STATUS_IDS),
    }),
    responses: { 200: z.array(uploadStatusSchema) },
  },
});
