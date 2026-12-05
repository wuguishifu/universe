import { type Infer, v } from 'convex/values';

export const itemKind = v.union(v.literal('photo'), v.literal('video'));
export type ItemKind = Infer<typeof itemKind>;

/**
 * - `pending`: never processed yet, so there's no thumbnail and the item isn't listed.
 * - `ready`: has its thumbnail, so it's listed. Stays `ready` while it's reprocessed.
 * - `failed`: its first processing failed (see `job.error`), so it isn't listed.
 * - `duplicate`: byte for byte another item of its album (`duplicateOf`), so it isn't listed,
 *   processed or backed up until someone says otherwise.
 */
export const itemStatus = v.union(
  v.literal('pending'),
  v.literal('ready'),
  v.literal('failed'),
  v.literal('duplicate'),
);
export type ItemStatus = Infer<typeof itemStatus>;

export const DERIVATIVE_KINDS = [
  'thumb',
  'display',
  'hover',
  'preview',
] as const;
/**
 * - `thumb`: for the grid, fit within 512px. A video's is its poster frame.
 * - `display`: for the lightbox, fit within 2048px. A video's is its poster frame.
 * - `hover`: a short muted loop for videos and Live Photos.
 * - `preview`: a web-playable 1080p H.264 copy of a video.
 */
export const derivativeKind = v.union(
  v.literal('thumb'),
  v.literal('display'),
  v.literal('hover'),
  v.literal('preview'),
);
export type DerivativeKind = Infer<typeof derivativeKind>;

/** An S3 object, with what its listing said about it when it was saved. */
export const s3Object = v.object({
  bucket: v.string(),
  key: v.string(),
  etag: v.string(),
  sizeBytes: v.number(),
});
export type S3Object = Infer<typeof s3Object>;

/** What janktm-service read from the original's metadata. Everything's optional: files lie. */
export const mediaInfo = v.object({
  /** As stored, before `orientation` or `rotationDeg`. */
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  durationMs: v.optional(v.number()),
  /** EXIF orientation, 1-8. */
  orientation: v.optional(v.number()),
  /** A video's display rotation, in degrees clockwise. */
  rotationDeg: v.optional(v.number()),
  /** A video with an HDR transfer function (HLG or PQ), which needs tone mapping. */
  hdr: v.optional(v.boolean()),
  /** The same for a Live Photo's motion. */
  motionHdr: v.optional(v.boolean()),
});
export type MediaInfo = Infer<typeof mediaInfo>;

/** Which of janktm-service's capture time sources won, best first. */
export const takenAtSource = v.union(
  /** EXIF DateTimeOriginal with OffsetTimeOriginal, or Apple's QuickTime creationdate. */
  v.literal('metadata'),
  /** EXIF DateTimeOriginal without an offset, read in the service's default time zone. */
  v.literal('metadataLocal'),
  /** A video's mvhd creation time (UTC). */
  v.literal('mvhd'),
  v.literal('filename'),
  /** The date the album's title starts with (named for the folders albums were imported from). */
  v.literal('folder'),
  /** The object's S3 LastModified, which is really when it was uploaded. */
  v.literal('lastModified'),
);
export type TakenAtSource = Infer<typeof takenAtSource>;

/** An S3 object, by location only. */
export const s3Location = v.object({ bucket: v.string(), key: v.string() });
export type S3Location = Infer<typeof s3Location>;

/** A generated file in the derived bucket. */
export const derivative = v.object({
  bucket: v.string(),
  key: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  durationMs: v.optional(v.number()),
});
export type Derivative = Infer<typeof derivative>;

export const derivatives = v.object({
  thumb: v.optional(derivative),
  display: v.optional(derivative),
  hover: v.optional(derivative),
  preview: v.optional(derivative),
});
export type Derivatives = Infer<typeof derivatives>;

/**
 * The item's latest processing job. A job's results only apply while its `token` is the item's:
 * queueing a new job (a reprocess) makes the old one's results stale.
 */
export const itemJob = v.object({
  /** Also the job's idempotency key in BullMQ, so it's a UUID (no ':'). */
  token: v.string(),
  state: v.union(v.literal('queued'), v.literal('failed')),
  derivatives: v.array(derivativeKind),
  queuedAt: v.number(),
  error: v.optional(v.string()),
});
export type ItemJob = Infer<typeof itemJob>;

/**
 * An upload from the app, from its first URL to the item it becomes:
 * - `uploading`: the browser has URLs and is sending the file.
 * - `uploaded`: the browser says it's all there. janktm-service moves it into the originals bucket
 *   and makes its item (then `done`), or finds it isn't what was signed for (then `failed`).
 * - `done`: it's `itemId` now, which is processed like any other item.
 * - `failed`: see `error`.
 * - `aborted`: the browser gave up on it, or it was never finished (`error: 'expired'`).
 */
export const uploadStatus = v.union(
  v.literal('uploading'),
  v.literal('uploaded'),
  v.literal('done'),
  v.literal('failed'),
  v.literal('aborted'),
);
export type UploadStatus = Infer<typeof uploadStatus>;

/**
 * The item's original's copy in the backup store (AWS), made by backups-worker after the upload
 * became an item. Unset for items imported before uploads, which were backed up by other means.
 * - `queued`: set with the item, before its backup is queued, so a backup that never got queued
 *   (or never reported back) can still be found and retried.
 * - `done`: the copy is there, checked end to end by its CRC64NVME.
 * - `failed`: every attempt failed (see `error`).
 *
 * `queued` and `failed` ones are retried with janktm-service's `POST /api/backups/retry`.
 */
export const itemBackup = v.union(
  v.object({ status: v.literal('queued'), queuedAt: v.number() }),
  v.object({
    status: v.literal('done'),
    bucket: v.string(),
    key: v.string(),
    /** Null in a bucket without versioning. */
    versionId: v.union(v.string(), v.null()),
    /** The whole object's CRC64NVME, base64, as S3 has it. */
    checksumCrc64nvme: v.string(),
    sizeBytes: v.number(),
    storageClass: v.string(),
    backedUpAt: v.number(),
  }),
  v.object({
    status: v.literal('failed'),
    error: v.string(),
    failedAt: v.number(),
  }),
);
export type ItemBackup = Infer<typeof itemBackup>;
