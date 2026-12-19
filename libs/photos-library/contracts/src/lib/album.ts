import { z } from 'zod';

import { defineLiveTopics, liveTopic } from '@libs/live-events-core';

/**
 * A photos library's API, for a library's web app on behalf of a signed-in user. Times are
 * milliseconds since the epoch. Media URLs are presigned for the S3 store's public endpoint and
 * stay the same for hours, so browsers cache the media.
 */

export const ALBUM_ITEM_KINDS = ['photo', 'video'] as const;
export const albumItemKindSchema = z.enum(ALBUM_ITEM_KINDS);
export type AlbumItemKind = z.infer<typeof albumItemKindSchema>;

/** How many items a page of an album holds, unless the request asks for another size. */
export const ALBUM_PAGE_SIZE = 60;
export const MAX_ALBUM_PAGE_SIZE = 200;

/** Longest album title taken. */
export const MAX_ALBUM_TITLE_LENGTH = 200;

/**
 * Errors the album's routes answer with, by `code`, so the app can say what happened:
 * - `not_found`: the album, item or upload doesn't exist (or isn't the caller's upload).
 * - `empty_title`, `title_too_long`, `invalid_date`: an album's fields.
 * - `unsupported_file`, `empty_file`, `too_large`, `bad_checksum`, `too_many_uploads`: an upload
 *   that can't start.
 * - `no_album`: an upload without an album, for an app where each needs one.
 * - `bad_motion`: a Live Photo's video that can't go with its still (see `startUploadBodySchema`).
 * - `not_uploading`, `not_started`, `bad_upload`, `too_many_parts`, `bad_part`: a multipart upload
 *   used out of order.
 */
export const albumErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  /** For `too_large`. */
  maxBytes: z.number().optional(),
});
export type AlbumError = z.infer<typeof albumErrorSchema>;

export const signedMediaSchema = z.object({
  url: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  durationMs: z.number().optional(),
});
export type SignedMedia = z.infer<typeof signedMediaSchema>;

export const albumSchema = z.object({
  id: z.string(),
  /** For URLs. Set once, so links survive title edits. */
  slug: z.string(),
  title: z.string(),
  /** Listed (ready) items. */
  itemCount: z.number().int(),
  /** The first and last listed items' capture times. */
  startAt: z.number().nullable(),
  endAt: z.number().nullable(),
  /** When the album happened, set by hand. Albums are sorted by it, or by `addedAt` without. */
  happenedAt: z.number().nullable(),
  /** When the album was made. */
  addedAt: z.number(),
  /** When it last changed: an edit, or an item listed or unlisted. */
  updatedAt: z.number(),
  /** The chosen cover's thumbnail while it's listed, else the first listed item's. */
  cover: signedMediaSchema.nullable(),
});
export type Album = z.infer<typeof albumSchema>;

/** An item as the grid shows it. */
export const albumItemSummarySchema = z.object({
  id: z.string(),
  /** The album it's shown in; null in its uploader's library. */
  albumId: z.string().nullable(),
  kind: albumItemKindSchema,
  isLivePhoto: z.boolean(),
  /** Its file name, e.g. "IMG_5974.HEIC". */
  name: z.string(),
  takenAt: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  durationMs: z.number().nullable(),
  thumb: signedMediaSchema.nullable(),
  /** A short muted loop, for anything that moves. */
  hover: signedMediaSchema.nullable(),
  /** Whether the caller may delete it, or add or move it to another album: they uploaded it. */
  canDelete: z.boolean(),
});
export type AlbumItemSummary = z.infer<typeof albumItemSummarySchema>;

export const albumItemsPageSchema = z.object({
  items: z.array(albumItemSummarySchema),
  /** From 1. A page past the end has no items. */
  page: z.number().int(),
  pageSize: z.number().int(),
  pageCount: z.number().int(),
  total: z.number().int(),
});
export type AlbumItemsPage = z.infer<typeof albumItemsPageSchema>;

export const albumItemsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_ALBUM_PAGE_SIZE)
    .default(ALBUM_PAGE_SIZE),
});

const neighborSchema = z.object({
  id: z.string(),
  /** Its lightbox image, to preload. */
  display: signedMediaSchema.nullable(),
});

/** An item with everything to show it full size. */
export const itemMediaSchema = albumItemSummarySchema.extend({
  display: signedMediaSchema.nullable(),
  /** A web-playable copy of a video, or a Live Photo's motion at full size with its sound. */
  preview: signedMediaSchema.nullable(),
  /** A download of the original file. */
  original: z.object({ url: z.string(), sizeBytes: z.number() }),
});
export type ItemMedia = z.infer<typeof itemMediaSchema>;

/** One listed item, with everything the lightbox shows. */
export const albumItemSchema = itemMediaSchema.extend({
  /**
   * The items either side of it, in the order of the album `albumId`. That's the one it was asked for
   * in, unless the item isn't there (or the caller can't see it): then it's another that has it. In
   * the library, they're in its order.
   */
  prev: neighborSchema.nullable(),
  next: neighborSchema.nullable(),
  /** The page of `ALBUM_PAGE_SIZE` it's on, from 1. */
  page: z.number().int(),
});
export type AlbumItem = z.infer<typeof albumItemSchema>;

// MARK: uploads

/** Most uploads one `statuses` call takes. */
export const MAX_UPLOAD_STATUS_IDS = 500;
/** Most parts one `signParts` call signs. */
export const MAX_PARTS_PER_SIGN = 50;
/** Largest Live Photo video taken, so it always goes up in one PUT. Real ones are a few MB. */
export const MAX_MOTION_BYTES = 32 * 1024 ** 2;

export const startUploadBodySchema = z.object({
  /** Left out for a file that's only for the caller's library, if the app has those (else `no_album`). */
  albumId: z.string().optional(),
  fileName: z.string(),
  sizeBytes: z.number(),
  /** `File.lastModified`. */
  lastModified: z.number().optional(),
  /** The file's CRC64NVME, base64. A single PUT needs it; a part's goes to `signParts`. */
  checksumCrc64nvme: z.string().optional(),
  /**
   * A Live Photo's video, for a still (JPEG or HEIC) that's one: a MOV with the same Apple content
   * identifier, sent in one PUT (at most `MAX_MOTION_BYTES`). Promoting checks they match.
   */
  motion: z
    .object({
      fileName: z.string(),
      sizeBytes: z.number(),
      /** The whole video's CRC64NVME, base64. */
      checksumCrc64nvme: z.string(),
    })
    .optional(),
});
export type StartUploadBody = z.infer<typeof startUploadBodySchema>;

const signedRequestSchema = z.object({
  url: z.string(),
  /** Send exactly these with it: they're signed. */
  headers: z.record(z.string(), z.string()),
});

/**
 * - `single`: PUT the file to `url` with `headers`.
 * - `multipart`: POST to `createUrl` with `createHeaders`; the response's `<UploadId>` goes to
 *   `signParts`. Every part is `partSize` bytes but the last.
 * - `duplicate`: an item has this file already, by its checksum and size (`duplicateOf`), so there's
 *   nothing to send or `complete`. If the album has it, the upload is `duplicate`. If only the caller
 *   does, their item has been added to the album, and the upload is as far as that item is (`ready`,
 *   say). Without an album, the caller has it, and the upload is `duplicate`.
 *
 * An upload started with `motion` has it too: PUT the video there, before `complete`.
 */
export const startedUploadSchema = z.discriminatedUnion('mode', [
  z.object({
    uploadId: z.string(),
    mode: z.literal('single'),
    url: z.string(),
    headers: z.record(z.string(), z.string()),
    motion: signedRequestSchema.optional(),
  }),
  z.object({
    uploadId: z.string(),
    mode: z.literal('multipart'),
    partSize: z.number().int(),
    partCount: z.number().int(),
    createUrl: z.string(),
    createHeaders: z.record(z.string(), z.string()),
    motion: signedRequestSchema.optional(),
  }),
  z.object({
    uploadId: z.string(),
    mode: z.literal('duplicate'),
    duplicateOf: z.string(),
  }),
]);
export type StartedUpload = z.infer<typeof startedUploadSchema>;

export const signPartsBodySchema = z.object({
  /** S3's upload ID, from the create response. Every call must send the same one. */
  s3UploadId: z.string(),
  parts: z
    .array(
      z.object({
        /** From 1. */
        partNumber: z.number().int(),
        /** The part's CRC64NVME, base64. */
        checksumCrc64nvme: z.string(),
      }),
    )
    .max(MAX_PARTS_PER_SIGN),
});

export const signedPartsSchema = z.object({
  parts: z.array(signedRequestSchema.extend({ partNumber: z.number().int() })),
  /** Completes the upload: POST the parts' XML to it. */
  completeUrl: z.string(),
});

export const abortUploadBodySchema = z.object({
  /** S3's upload ID, if `signParts` never got it. */
  s3UploadId: z.string().optional(),
});

/**
 * Where an upload is, from sending to a listed item:
 * - `processing`: up, and being moved, made an item, or processed.
 * - `ready`: its item is in the album, or the caller's library.
 * - `duplicate`: the album (or the library) already had this file (`duplicateOf`), so it was dropped.
 * - `failed`: at `stage` `upload` it never became an item, and sending it again is the retry. At
 *   `processing` its item is in the album but failed, and reprocessing it can still list it.
 */
export const uploadStatusSchema = z.discriminatedUnion('state', [
  z.object({
    uploadId: z.string(),
    state: z.enum(['uploading', 'processing', 'ready', 'aborted']),
    /** Its item, once it's one: part way through `processing`. */
    itemId: z.string().optional(),
  }),
  z.object({
    uploadId: z.string(),
    state: z.literal('duplicate'),
    duplicateOf: z.string().nullable(),
  }),
  z.object({
    uploadId: z.string(),
    state: z.literal('failed'),
    stage: z.enum(['upload', 'processing']),
    error: z.string(),
  }),
]);
export type UploadStatus = z.infer<typeof uploadStatusSchema>;

// MARK: live events

/**
 * What a library's service tells its web app about as it happens (see `@libs/live-events-core`),
 * on its event stream:
 * - `albums`: the list of albums changed (one was made or edited, or its items or cover did).
 * - `album`: an album's items changed, by its ID.
 * - `uploads`: a user's uploads moved on, or what they uploaded changed (processed, deleted, or put in
 *   or taken out of an album), by the user's ID: only that user can subscribe.
 */
export const PHOTOS_LIBRARY_LIVE_TOPICS = defineLiveTopics({
  albums: liveTopic('albums', z.object({ albumId: z.string() })),
  album: liveTopic('album', z.object({}), { perId: true }),
  uploads: liveTopic('uploads', z.object({ uploadIds: z.array(z.string()) }), {
    perId: true,
  }),
});
