import { z } from 'zod';

import {
  abortUploadBodySchema,
  MAX_UPLOAD_STATUS_IDS,
  signedPartsSchema,
  signPartsBodySchema,
  startedUploadSchema,
  startUploadBodySchema,
  uploadStatusSchema,
} from '../album';
import { oc } from '../contract';

/** Why a file can't be uploaded, for `start` and any route of an app's own that does the same. */
export const startUploadErrors = {
  unsupported_file: { status: 400 },
  empty_file: { status: 400 },
  bad_checksum: { status: 400 },
  /** A Live Photo's video that can't go with its still (see `startUploadBodySchema`). */
  bad_motion: { status: 400 },
  not_found: { status: 404 },
  too_large: { status: 413, data: z.object({ maxBytes: z.number() }) },
  too_many_uploads: { status: 429 },
};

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
export const uploadsRoutes = {
  start: oc
    .route({
      method: 'POST',
      path: '/',
      successStatus: 201,
      description:
        "Starts uploading a file, into an album if it has one. Call it as the file's turn comes: its URL lasts an hour.",
    })
    .input(z.object({ body: startUploadBodySchema }))
    .output(startedUploadSchema)
    .errors({
      /** For an app where every upload needs an album. */
      no_album: { status: 400 },
      ...startUploadErrors,
    }),
  signParts: oc
    .route({
      method: 'POST',
      path: '/{uploadId}/parts',
      description:
        "URLs for some of a multipart upload's parts, and the one that completes it. Ask for none to get a fresh completion URL.",
    })
    .input(
      z.object({
        params: z.object({ uploadId: z.string() }),
        body: signPartsBodySchema,
      }),
    )
    .output(signedPartsSchema)
    .errors({
      not_started: { status: 400 },
      bad_part: { status: 400 },
      bad_checksum: { status: 400 },
      not_found: { status: 404 },
      /** It's over, or it isn't a multipart upload. */
      not_uploading: { status: 409 },
      /** Another `s3UploadId` than the first call's. */
      bad_upload: { status: 409 },
    }),
  complete: oc
    .route({
      method: 'POST',
      path: '/{uploadId}/complete',
      successStatus: 204,
      description:
        'Says a file is all up. Calling it again once it has worked does nothing.',
    })
    .input(z.object({ params: z.object({ uploadId: z.string() }) }))
    .output(z.void())
    .errors({
      not_found: { status: 404 },
      /** A multipart upload that never signed a part. */
      not_started: { status: 409 },
      not_uploading: { status: 409 },
    }),
  abort: oc
    .route({
      method: 'POST',
      path: '/{uploadId}/abort',
      description:
        'Gives up on an upload. For a multipart upload, returns the URL that aborts it in S3, for the browser to DELETE.',
    })
    .input(
      z.object({
        params: z.object({ uploadId: z.string() }),
        body: abortUploadBodySchema,
      }),
    )
    .output(z.object({ abortUrl: z.string().nullable() }))
    .errors({ not_found: { status: 404 } }),
  statuses: oc
    .route({
      method: 'POST',
      path: '/statuses',
      description:
        "Where the caller's uploads are. Others' uploads, and IDs that aren't uploads, are left out.",
    })
    .input(
      z.object({
        body: z.object({
          uploadIds: z.array(z.string()).max(MAX_UPLOAD_STATUS_IDS),
        }),
      }),
    )
    .output(z.array(uploadStatusSchema)),
};
