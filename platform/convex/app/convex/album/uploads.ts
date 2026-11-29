import { ConvexError, v } from 'convex/values';

import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type QueryCtx,
} from '../_generated/server';
import { requireAppAccess, type Viewer } from '../access/helpers';

import {
  albumMutation,
  albumQuery,
  assertJanktmSecret,
  janktmSecret,
} from './auth';
import {
  derivativesFor,
  type JobInput,
  newJob,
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
import {
  abortMultipartUpload,
  completeMultipartUpload,
  createMultipartUpload,
  presignUpload,
  StorageError,
  uploadStorageFromEnv,
} from './uploadStorage';
import { mediaInfo, s3Object, takenAtSource } from './validators';

/**
 * Uploads from janktm-web into an album. Bytes go straight from the browser to Garage's incoming
 * bucket on presigned URLs; Convex only signs them and keeps track.
 * 1. `start` a file: a single PUT's URL, or for a big file a multipart upload, whose parts'
 *    URLs `signParts` gives a few at a time.
 * 2. `complete` it once every byte is up (or `abort` it). It's then `uploaded`.
 * 3. janktm-service watches `toPromote`: it checks each file is what was signed for, moves it into
 *    the originals bucket, and `addItem` makes it an item, which is processed like an import.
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

const fileArgs = {
  albumId: v.string(),
  fileName: v.string(),
  sizeBytes: v.number(),
  /** `File.lastModified`. */
  lastModified: v.optional(v.number()),
};

type StartResult = {
  uploadId: Id<'albumUploads'>;
  /** Send it as the PUT's Content-Type (it's signed). */
  contentType: string;
} & (
  | { mode: 'single'; url: string }
  /** Every part is `partSize` bytes but the last. */
  | { mode: 'multipart'; partSize: number; partCount: number }
);

// MARK: janktm-web

/**
 * Starts uploading a file into an album. Call it as the file's turn comes, not for a whole batch
 * at once: the single PUT's URL lasts an hour.
 *
 * @throws ConvexError `not_found` (album), `unsupported_file`, `empty_file`, `too_large`,
 *   `too_many_uploads`, or `storage_unavailable`.
 */
export const start = action({
  args: fileArgs,
  handler: async (ctx, args): Promise<StartResult> => {
    const upload: Doc<'albumUploads'> = await ctx.runMutation(
      internal.album.uploads.create,
      args,
    );
    const storage = uploadStorageFromEnv(process.env);
    const base = { uploadId: upload._id, contentType: upload.contentType };
    if (!upload.multipart) {
      const url = await presignUpload(storage, {
        key: upload.incoming.key,
        headers: {
          'content-type': upload.contentType,
          'content-length': String(upload.sizeBytes),
        },
      });
      return { ...base, mode: 'single', url };
    }

    let multipartUploadId: string;
    try {
      multipartUploadId = await createMultipartUpload(
        storage,
        upload.incoming.key,
        upload.contentType,
      );
    } catch (error) {
      const message = messageOf(error);
      await ctx.runMutation(internal.album.uploads.setFailed, {
        uploadId: upload._id,
        error: message,
      });
      throw new ConvexError({ code: 'storage_unavailable' as const, message });
    }
    await ctx.runMutation(internal.album.uploads.setMultipartId, {
      uploadId: upload._id,
      multipartUploadId,
    });
    return {
      ...base,
      mode: 'multipart',
      partSize: PART_BYTES,
      partCount: upload.multipart.partCount,
    };
  },
});

/**
 * URLs for some of a multipart upload's parts (1-based), each signed for its exact size, valid for
 * an hour. Ask for a few at a time as they're needed.
 *
 * @throws ConvexError `not_found`, `not_uploading`, `too_many_parts`, or `bad_part`.
 */
export const signParts = albumMutation({
  args: { uploadId: v.string(), partNumbers: v.array(v.number()) },
  handler: async (ctx, { uploadId, partNumbers }) => {
    const upload = await ownUpload(ctx, ctx.viewer, uploadId);
    const s3UploadId = upload.multipart?.uploadId;
    if (upload.status !== 'uploading' || !upload.multipart || !s3UploadId) {
      throw new ConvexError({ code: 'not_uploading' as const });
    }
    if (partNumbers.length > MAX_PARTS_PER_SIGN) {
      throw new ConvexError({ code: 'too_many_parts' as const });
    }
    const { partCount } = upload.multipart;
    if (
      partNumbers.some((n) => !Number.isInteger(n) || n < 1 || n > partCount)
    ) {
      throw new ConvexError({ code: 'bad_part' as const });
    }
    const storage = uploadStorageFromEnv(process.env);
    return await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await presignUpload(storage, {
          key: upload.incoming.key,
          headers: {
            'content-length': String(partBytes(upload.sizeBytes, partNumber)),
          },
          part: { uploadId: s3UploadId, partNumber },
        }),
      })),
    );
  },
});

/**
 * Says a file is all up: for a multipart upload, with every part's ETag, which this assembles.
 * Calling it again once it's worked does nothing.
 *
 * @throws ConvexError `not_found`, `not_uploading`, `missing_parts`, or `storage_error`.
 */
export const complete = action({
  args: {
    uploadId: v.string(),
    parts: v.optional(
      v.array(v.object({ partNumber: v.number(), etag: v.string() })),
    ),
  },
  handler: async (ctx, { uploadId, parts }): Promise<null> => {
    const upload: Doc<'albumUploads'> = await ctx.runQuery(
      internal.album.uploads.forViewer,
      { uploadId },
    );
    if (upload.status === 'uploaded' || upload.status === 'done') return null;
    if (upload.status !== 'uploading') {
      throw new ConvexError({ code: 'not_uploading' as const });
    }
    if (upload.multipart) {
      const s3UploadId = upload.multipart.uploadId;
      if (!s3UploadId)
        throw new ConvexError({ code: 'not_uploading' as const });
      if (!parts || !isEveryPart(parts, upload.multipart.partCount)) {
        throw new ConvexError({ code: 'missing_parts' as const });
      }
      try {
        await completeMultipartUpload(
          uploadStorageFromEnv(process.env),
          upload.incoming.key,
          s3UploadId,
          parts,
        );
      } catch (error) {
        // An earlier call completed it, then didn't get to mark it uploaded. If it really is gone,
        // janktm-service won't find the object and fails it.
        const completedBefore =
          error instanceof StorageError && error.code === 'NoSuchUpload';
        if (!completedBefore) {
          throw new ConvexError({
            code: 'storage_error' as const,
            message: messageOf(error),
          });
        }
      }
    }
    await ctx.runMutation(internal.album.uploads.markUploaded, {
      uploadId: upload._id,
    });
    return null;
  },
});

/** Gives up on an upload that's still `uploading`. */
export const abort = action({
  args: { uploadId: v.string() },
  handler: async (ctx, { uploadId }): Promise<null> => {
    const upload: Doc<'albumUploads'> | null = await ctx.runMutation(
      internal.album.uploads.markAborted,
      { uploadId },
    );
    const s3UploadId = upload?.multipart?.uploadId;
    if (upload && s3UploadId) {
      try {
        await abortMultipartUpload(
          uploadStorageFromEnv(process.env),
          upload.incoming.key,
          s3UploadId,
        );
      } catch {
        // The incoming bucket's lifecycle rule aborts it anyway.
      }
    }
    return null;
  },
});

/**
 * Where the caller's uploads are, from sending to a listed item. Others' uploads, and IDs that
 * aren't uploads, are left out.
 * - `processing`: up, and being moved, made an item, or processed.
 * - `ready`: its item is in the album.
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
  | { state: 'failed'; error: string };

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
      return { state: 'failed', error: upload.error ?? 'Upload failed' };
    case 'done':
      if (!item) return { state: 'failed', error: 'Removed' };
      if (item.status === 'ready') return { state: 'ready' };
      if (item.status === 'failed') {
        return {
          state: 'failed',
          error: item.job?.error ?? 'Processing failed',
        };
      }
      return { state: 'processing' };
  }
}

// MARK: internal

export const create = internalMutation({
  args: fileArgs,
  handler: async (ctx, args): Promise<Doc<'albumUploads'>> => {
    const viewer = await requireAppAccess(ctx, 'janktm');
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
        q.eq('uploaderId', viewer.userId).eq('status', 'uploading'),
      )
      .take(MAX_IN_FLIGHT);
    if (inFlight.length >= MAX_IN_FLIGHT) {
      throw new ConvexError({ code: 'too_many_uploads' as const });
    }

    const partCount = partCountFor(args.sizeBytes);
    const fields = {
      albumId: album._id,
      uploaderId: viewer.userId,
      fileName,
      kind: format.kind,
      contentType: format.contentType,
      sizeBytes: args.sizeBytes,
      lastModified: plausibleTime(args.lastModified),
      incoming: {
        bucket: uploadStorageFromEnv(process.env).bucket,
        key: crypto.randomUUID(),
      },
      multipart: partCount === null ? undefined : { partCount },
      status: 'uploading' as const,
    };
    const saved = await ctx.db.get(
      'albumUploads',
      await ctx.db.insert('albumUploads', fields),
    );
    if (!saved) throw new Error('Upload vanished as it was made');
    return saved;
  },
});

export const setMultipartId = internalMutation({
  args: { uploadId: v.id('albumUploads'), multipartUploadId: v.string() },
  handler: async (ctx, { uploadId, multipartUploadId }) => {
    const upload = await ctx.db.get('albumUploads', uploadId);
    if (!upload?.multipart) return;
    await ctx.db.patch('albumUploads', uploadId, {
      multipart: { ...upload.multipart, uploadId: multipartUploadId },
    });
  },
});

export const setFailed = internalMutation({
  args: { uploadId: v.id('albumUploads'), error: v.string() },
  handler: async (ctx, { uploadId, error }) => {
    await ctx.db.patch('albumUploads', uploadId, {
      status: 'failed',
      error: error.slice(0, 1000),
    });
  },
});

export const forViewer = internalQuery({
  args: { uploadId: v.string() },
  handler: async (ctx, { uploadId }): Promise<Doc<'albumUploads'>> => {
    const viewer = await requireAppAccess(ctx, 'janktm');
    return await ownUpload(ctx, viewer, uploadId);
  },
});

export const markUploaded = internalMutation({
  args: { uploadId: v.id('albumUploads') },
  handler: async (ctx, { uploadId }) => {
    const upload = await ctx.db.get('albumUploads', uploadId);
    if (upload?.status !== 'uploading') return;
    await ctx.db.patch('albumUploads', uploadId, { status: 'uploaded' });
  },
});

/** Returns the upload if this aborted it. */
export const markAborted = internalMutation({
  args: { uploadId: v.string() },
  handler: async (ctx, { uploadId }): Promise<Doc<'albumUploads'> | null> => {
    const viewer = await requireAppAccess(ctx, 'janktm');
    const upload = await ownUpload(ctx, viewer, uploadId);
    if (upload.status !== 'uploading') return null;
    await ctx.db.patch('albumUploads', upload._id, { status: 'aborted' });
    return upload;
  },
});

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
          /** What a capture time can fall back to, like an imported album's folder. */
          albumName: album?.prefix ?? album?.title ?? '',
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
 * returns its job to queue. A retry returns the job again while it's still queued.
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
  ): Promise<{ toQueue: JobInput[] }> => {
    assertJanktmSecret(secret);
    const uploadId = ctx.db.normalizeId('albumUploads', rawId);
    const upload = uploadId && (await ctx.db.get('albumUploads', uploadId));
    if (!upload) return { toQueue: [] };
    if (upload.status === 'done') {
      const existing = upload.itemId
        ? await ctx.db.get('albumItems', upload.itemId)
        : null;
      return {
        toQueue:
          existing?.job?.state === 'queued' ? [toJobInput(existing)] : [],
      };
    }
    if (upload.status !== 'uploaded') return { toQueue: [] };

    const itemId = await ctx.db.insert('albumItems', {
      ...item,
      albumId: upload.albumId,
      fileName: upload.fileName,
      source: 'upload',
      kind: upload.kind,
      status: 'pending',
      derivatives: {},
      job: newJob(derivativesFor(upload.kind, false)),
    });
    await ctx.db.patch('albumUploads', upload._id, { status: 'done', itemId });
    await updateAlbumStats(ctx, upload.albumId, { items: 1 });
    const saved = await ctx.db.get('albumItems', itemId);
    return { toQueue: saved ? [toJobInput(saved)] : [] };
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

/** Exactly parts 1 to `partCount`, once each. */
function isEveryPart(
  parts: { partNumber: number }[],
  partCount: number,
): boolean {
  const numbers = new Set(parts.map((part) => part.partNumber));
  if (parts.length !== partCount || numbers.size !== partCount) return false;
  for (let n = 1; n <= partCount; n++) if (!numbers.has(n)) return false;
  return true;
}

/** A browser's last-modified time, if it's a time at all (after 1990, and not in the future). */
function plausibleTime(time: number | undefined): number | undefined {
  if (time === undefined || !Number.isFinite(time)) return undefined;
  return time > Date.UTC(1990, 0, 1) && time < Date.now() + 24 * 60 * 60 * 1000
    ? time
    : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
