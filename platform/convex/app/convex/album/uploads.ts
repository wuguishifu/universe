import { ConvexError, v } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from '../_generated/server';
import type { Viewer } from '../access/helpers';

import {
  albumMutation,
  albumQuery,
  assertJanktmSecret,
  janktmSecret,
} from './auth';
import {
  type BackupInput,
  derivativesFor,
  type JobInput,
  newJob,
  toBackupInput,
  toJobInput,
  updateAlbumStats,
} from './helpers';
import {
  cleanFileName,
  MAX_UPLOAD_BYTES,
  PART_BYTES,
  partBytes,
  partCountFor,
  uploadFormat,
} from './uploadRules';
import { presignUpload, uploadStorageFromEnv } from './uploadStorage';
import { mediaInfo, s3Object, takenAtSource } from './validators';

/**
 * Uploads from janktm-web into an album. Bytes go straight from the browser to Garage's incoming
 * bucket, and so does every other request to Garage: Convex only signs them and keeps track, so it
 * never needs to reach Garage itself.
 * 1. `start` a file: a single PUT's URL, or for a big file the URL that creates a multipart upload.
 *    The browser sends S3's upload ID back with its first `signParts`, which signs parts' URLs a
 *    few at a time, and the one that completes it.
 * 2. `complete` it once every byte is up (or `abort` it). It's then `uploaded`.
 * 3. janktm-service watches `toPromote`: it checks each file is what was signed for, moves it into
 *    the originals bucket, and `addItem` makes it an item, which is then processed.
 *    `statuses` follows it from there to `ready`.
 */

/** Uploads one person can have `uploading` at once (a reload leaves its few behind). */
const MAX_IN_FLIGHT = 100;
/** Most parts one `signParts` signs. */
const MAX_PARTS_PER_SIGN = 50;
/** Most uploads one `statuses` takes. */
const MAX_STATUS_IDS = 500;
/** Uploads janktm-service gets at once. */
const PROMOTE_BATCH = 50;
/** Unfinished uploads are given up on after this (the incoming bucket aborts their parts sooner). */
const EXPIRE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/** Longer than any upload ID S3 hands out. */
const MAX_S3_UPLOAD_ID = 1024;

// MARK: janktm-web

/**
 * Starts uploading a file into an album. Call it as the file's turn comes, not for a whole batch
 * at once: its URL lasts an hour.
 * - `single`: PUT the file to `url` with `contentType` as its Content-Type.
 * - `multipart`: POST to `createUrl` with `contentType` as its Content-Type; the response's
 *   `<UploadId>` goes to `signParts`. Every part is `partSize` bytes but the last.
 *
 * @throws ConvexError `not_found` (album), `unsupported_file`, `empty_file`, `too_large`, or
 *   `too_many_uploads`.
 */
export const start = albumMutation({
  args: {
    albumId: v.string(),
    fileName: v.string(),
    sizeBytes: v.number(),
    /** `File.lastModified`. */
    lastModified: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const albumId = ctx.db.normalizeId('albumAlbums', args.albumId);
    const album = albumId && (await ctx.db.get('albumAlbums', albumId));
    if (!album) throw new ConvexError({ code: 'not_found' as const });

    const fileName = cleanFileName(args.fileName);
    const format = fileName === null ? undefined : uploadFormat(fileName);
    if (fileName === null || !format) {
      throw new ConvexError({ code: 'unsupported_file' as const });
    }
    if (!Number.isSafeInteger(args.sizeBytes) || args.sizeBytes <= 0) {
      throw new ConvexError({ code: 'empty_file' as const });
    }
    if (args.sizeBytes > MAX_UPLOAD_BYTES) {
      throw new ConvexError({
        code: 'too_large' as const,
        maxBytes: MAX_UPLOAD_BYTES,
      });
    }
    const inFlight = await ctx.db
      .query('albumUploads')
      .withIndex('by_uploader_status', (q) =>
        q.eq('uploaderId', ctx.viewer.userId).eq('status', 'uploading'),
      )
      .take(MAX_IN_FLIGHT);
    if (inFlight.length >= MAX_IN_FLIGHT) {
      throw new ConvexError({ code: 'too_many_uploads' as const });
    }

    const storage = uploadStorageFromEnv(process.env);
    const key = crypto.randomUUID();
    const partCount = partCountFor(args.sizeBytes);
    const uploadId: Id<'albumUploads'> = await ctx.db.insert('albumUploads', {
      albumId: album._id,
      uploaderId: ctx.viewer.userId,
      fileName,
      kind: format.kind,
      contentType: format.contentType,
      sizeBytes: args.sizeBytes,
      lastModified: plausibleTime(args.lastModified),
      incoming: { bucket: storage.bucket, key },
      multipart: partCount === null ? undefined : { partCount },
      status: 'uploading',
    });
    const { contentType } = format;

    if (partCount === null) {
      return {
        uploadId,
        contentType,
        mode: 'single' as const,
        url: await presignUpload(storage, key, {
          kind: 'put',
          contentType,
          sizeBytes: args.sizeBytes,
        }),
      };
    }
    return {
      uploadId,
      contentType,
      mode: 'multipart' as const,
      partSize: PART_BYTES,
      partCount,
      createUrl: await presignUpload(storage, key, {
        kind: 'create',
        contentType,
      }),
    };
  },
});

/**
 * URLs for some of a multipart upload's parts (1-based), each signed for its exact size, and the
 * one that completes it, all valid for an hour. Ask for a few parts at a time as they're needed,
 * and for none to get a fresh completion URL. The first call saves `s3UploadId`, from the create
 * response; later ones must send the same one.
 *
 * @throws ConvexError `not_found`, `not_uploading`, `not_started`, `bad_upload`,
 *   `too_many_parts`, or `bad_part`.
 */
export const signParts = albumMutation({
  args: {
    uploadId: v.string(),
    s3UploadId: v.string(),
    partNumbers: v.array(v.number()),
  },
  handler: async (ctx, args) => {
    const upload = await ownUpload(ctx, ctx.viewer, args.uploadId);
    const { multipart } = upload;
    if (upload.status !== 'uploading' || !multipart) {
      throw new ConvexError({ code: 'not_uploading' as const });
    }
    if (args.s3UploadId === '' || args.s3UploadId.length > MAX_S3_UPLOAD_ID) {
      throw new ConvexError({ code: 'not_started' as const });
    }
    if (!multipart.uploadId) {
      await ctx.db.patch('albumUploads', upload._id, {
        multipart: { ...multipart, uploadId: args.s3UploadId },
      });
    } else if (multipart.uploadId !== args.s3UploadId) {
      throw new ConvexError({ code: 'bad_upload' as const });
    }
    const { partNumbers } = args;
    if (partNumbers.length > MAX_PARTS_PER_SIGN) {
      throw new ConvexError({ code: 'too_many_parts' as const });
    }
    if (
      partNumbers.some(
        (n) => !Number.isInteger(n) || n < 1 || n > multipart.partCount,
      )
    ) {
      throw new ConvexError({ code: 'bad_part' as const });
    }

    const storage = uploadStorageFromEnv(process.env);
    const { key } = upload.incoming;
    const s3UploadId = args.s3UploadId;
    return {
      parts: await Promise.all(
        partNumbers.map(async (partNumber) => ({
          partNumber,
          url: await presignUpload(storage, key, {
            kind: 'part',
            uploadId: s3UploadId,
            partNumber,
            sizeBytes: partBytes(upload.sizeBytes, partNumber),
          }),
        })),
      ),
      completeUrl: await presignUpload(storage, key, {
        kind: 'complete',
        uploadId: s3UploadId,
      }),
    };
  },
});

/**
 * Says a file is all up (a multipart upload completed, with the URL `signParts` gave). Calling it
 * again once it's worked does nothing. janktm-service checks the object is really there, and the
 * size it was signed for, before it becomes an item.
 *
 * @throws ConvexError `not_found`, `not_uploading`, or `not_started`.
 */
export const complete = albumMutation({
  args: { uploadId: v.string() },
  handler: async (ctx, { uploadId }) => {
    const upload = await ownUpload(ctx, ctx.viewer, uploadId);
    if (upload.status === 'uploaded' || upload.status === 'done') return null;
    if (upload.status !== 'uploading') {
      throw new ConvexError({ code: 'not_uploading' as const });
    }
    if (upload.multipart && !upload.multipart.uploadId) {
      throw new ConvexError({ code: 'not_started' as const });
    }
    await ctx.db.patch('albumUploads', upload._id, { status: 'uploaded' });
    return null;
  },
});

/**
 * Gives up on an upload that's still `uploading`. For a multipart upload, returns the URL that
 * aborts it on Garage, for the browser to DELETE (best effort: the incoming bucket's lifecycle
 * rule aborts it anyway). Pass `s3UploadId` if `signParts` never got it.
 */
export const abort = albumMutation({
  args: { uploadId: v.string(), s3UploadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const upload = await ownUpload(ctx, ctx.viewer, args.uploadId);
    // It's all up: nothing to abort.
    if (upload.status === 'uploaded' || upload.status === 'done') {
      return { abortUrl: null };
    }
    if (upload.status === 'uploading') {
      await ctx.db.patch('albumUploads', upload._id, { status: 'aborted' });
    }
    const s3UploadId =
      upload.multipart && (upload.multipart.uploadId ?? args.s3UploadId);
    if (!s3UploadId || s3UploadId.length > MAX_S3_UPLOAD_ID) {
      return { abortUrl: null };
    }
    return {
      abortUrl: await presignUpload(
        uploadStorageFromEnv(process.env),
        upload.incoming.key,
        { kind: 'abort', uploadId: s3UploadId },
      ),
    };
  },
});

/**
 * Where the caller's uploads are, from sending to a listed item. Others' uploads, and IDs that
 * aren't uploads, are left out.
 * - `processing`: up, and being moved, made an item, or processed.
 * - `ready`: its item is in the album.
 * - `failed`: at `stage` `upload`, it never became an item, and sending it again is the retry. At
 *   `processing`, its item is in the album but failed, and reprocessing it can still make it
 *   `ready`: sending it again would add a second item.
 */
export const statuses = albumQuery({
  args: { uploadIds: v.array(v.string()) },
  handler: async (ctx, { uploadIds }) => {
    if (uploadIds.length > MAX_STATUS_IDS) {
      throw new ConvexError({ code: 'too_many_uploads' as const });
    }
    const results = [];
    for (const rawId of uploadIds) {
      const id = ctx.db.normalizeId('albumUploads', rawId);
      const upload = id && (await ctx.db.get('albumUploads', id));
      if (!upload || upload.uploaderId !== ctx.viewer.userId) continue;
      const item = upload.itemId
        ? await ctx.db.get('albumItems', upload.itemId)
        : null;
      results.push({ uploadId: upload._id, ...stateOf(upload, item) });
    }
    return results;
  },
});

type UploadState =
  | { state: 'uploading' | 'processing' | 'ready' | 'aborted' }
  | { state: 'failed'; stage: 'upload' | 'processing'; error: string };

function stateOf(
  upload: Doc<'albumUploads'>,
  item: Doc<'albumItems'> | null,
): UploadState {
  switch (upload.status) {
    case 'uploading':
      return { state: 'uploading' };
    case 'uploaded':
      return { state: 'processing' };
    case 'aborted':
      return { state: 'aborted' };
    case 'failed':
      return {
        state: 'failed',
        stage: 'upload',
        error: upload.error ?? 'Upload failed',
      };
    case 'done':
      if (!item) return { state: 'failed', stage: 'upload', error: 'Removed' };
      if (item.status === 'ready') return { state: 'ready' };
      if (item.status === 'failed') {
        return {
          state: 'failed',
          stage: 'processing',
          error: item.job?.error ?? 'Processing failed',
        };
      }
      return { state: 'processing' };
  }
}

// MARK: cron

/** For the cron: gives up on uploads nobody finished. */
export const expireStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - EXPIRE_AFTER_MS;
    const stale = await ctx.db
      .query('albumUploads')
      .withIndex('by_status', (q) =>
        q.eq('status', 'uploading').lt('_creationTime', cutoff),
      )
      .take(200);
    for (const upload of stale) {
      await ctx.db.patch('albumUploads', upload._id, {
        status: 'aborted',
        error: 'expired',
      });
    }
  },
});

// MARK: janktm-service

/**
 * Uploads that are all up, oldest first, for janktm-service to move into the originals bucket.
 * It subscribes, so this reruns as uploads finish and as it adds their items.
 */
export const toPromote = query({
  args: { secret: janktmSecret },
  handler: async (ctx, { secret }) => {
    assertJanktmSecret(secret);
    const uploads = await ctx.db
      .query('albumUploads')
      .withIndex('by_status', (q) => q.eq('status', 'uploaded'))
      .take(PROMOTE_BATCH);
    return await Promise.all(
      uploads.map(async (upload) => {
        const album = await ctx.db.get('albumAlbums', upload.albumId);
        return {
          uploadId: upload._id,
          albumId: upload.albumId,
          /** A date it starts with is a capture time of last resort. */
          albumName: album?.title ?? '',
          fileName: upload.fileName,
          kind: upload.kind,
          contentType: upload.contentType,
          sizeBytes: upload.sizeBytes,
          lastModified: upload.lastModified ?? null,
          incoming: upload.incoming,
        };
      }),
    );
  },
});

/**
 * Makes a moved upload an item of its album (`pending`, so unlisted until it's processed) and
 * returns its job and its backup to queue. A retry returns the job again while it's still queued,
 * and the backup until it's done.
 */
export const addItem = mutation({
  args: {
    secret: janktmSecret,
    uploadId: v.string(),
    original: s3Object,
    media: mediaInfo,
    takenAt: v.number(),
    takenAtSource,
  },
  handler: async (
    ctx,
    { secret, uploadId: rawId, ...item },
  ): Promise<{ toQueue: JobInput[]; toBackup: BackupInput[] }> => {
    assertJanktmSecret(secret);
    const uploadId = ctx.db.normalizeId('albumUploads', rawId);
    const upload = uploadId && (await ctx.db.get('albumUploads', uploadId));
    if (!upload) return { toQueue: [], toBackup: [] };
    if (upload.status === 'done') {
      const existing = upload.itemId
        ? await ctx.db.get('albumItems', upload.itemId)
        : null;
      return {
        toQueue:
          existing?.job?.state === 'queued' ? [toJobInput(existing)] : [],
        toBackup:
          existing && existing.backup?.status !== 'done'
            ? [toBackupInput(existing)]
            : [],
      };
    }
    if (upload.status !== 'uploaded') return { toQueue: [], toBackup: [] };

    const itemId = await ctx.db.insert('albumItems', {
      ...item,
      albumId: upload.albumId,
      fileName: upload.fileName,
      kind: upload.kind,
      status: 'pending',
      derivatives: {},
      job: newJob(derivativesFor(upload.kind, false)),
      backup: { status: 'queued', queuedAt: Date.now() },
    });
    await ctx.db.patch('albumUploads', upload._id, { status: 'done', itemId });
    await updateAlbumStats(ctx, upload.albumId, { items: 1 });
    const saved = await ctx.db.get('albumItems', itemId);
    return {
      toQueue: saved ? [toJobInput(saved)] : [],
      toBackup: saved ? [toBackupInput(saved)] : [],
    };
  },
});

/** Fails an `uploaded` upload janktm-service couldn't make an item of. */
export const failUpload = mutation({
  args: { secret: janktmSecret, uploadId: v.string(), error: v.string() },
  handler: async (ctx, { secret, uploadId: rawId, error }) => {
    assertJanktmSecret(secret);
    const uploadId = ctx.db.normalizeId('albumUploads', rawId);
    const upload = uploadId && (await ctx.db.get('albumUploads', uploadId));
    if (upload?.status !== 'uploaded') return;
    await ctx.db.patch('albumUploads', upload._id, {
      status: 'failed',
      error: error.slice(0, 1000),
    });
  },
});

// MARK: helpers

async function ownUpload(
  ctx: QueryCtx,
  viewer: Viewer,
  rawId: string,
): Promise<Doc<'albumUploads'>> {
  const id = ctx.db.normalizeId('albumUploads', rawId);
  const upload = id && (await ctx.db.get('albumUploads', id));
  if (!upload || upload.uploaderId !== viewer.userId) {
    throw new ConvexError({ code: 'not_found' as const });
  }
  return upload;
}

/** A browser's last-modified time, if it's a time at all (after 1990, and not in the future). */
function plausibleTime(time: number | undefined): number | undefined {
  if (time === undefined || !Number.isFinite(time)) return undefined;
  return time > Date.UTC(1990, 0, 1) && time < Date.now() + 24 * 60 * 60 * 1000
    ? time
    : undefined;
}
