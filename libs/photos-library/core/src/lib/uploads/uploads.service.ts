import { Inject, Injectable } from '@nestjs/common';
import { type Queue } from 'bullmq';

import { randomUUID } from 'node:crypto';

import {
  MAX_MOTION_BYTES,
  MAX_UPLOAD_BYTES,
  type StartedUpload,
  type StartUploadBody,
  type UploadStatus,
} from '@libs/photos-library-contracts';

import { AlbumApiError } from '../common/album-error';
import { AlbumEvents } from '../common/album-events.service';
import { InjectPhotosLibraryConfig, type PhotosLibraryConfig } from '../config';
import {
  PHOTOS_LIBRARY_QUEUE_CONFIG,
  type PhotosLibraryJobData,
} from '../queue';
import { AlbumsStore } from '../store/albums.store';
import type { UploadRow } from '../store/db';
import {
  type UploadSaved,
  type UploadWithItem,
  UploadsStore,
} from '../store/uploads.store';

import {
  cleanFileName,
  isCrc64nvme,
  PART_BYTES,
  partBytes,
  partCountFor,
  uploadFormat,
} from './upload-rules';
import { presignUpload, type UploadStorageConfig } from './upload-signing';

type PromoteQueue = Queue<PhotosLibraryJobData<'promote'>>;

/** Uploads one person can have `uploading` at once (a reload leaves its few behind). */
const MAX_IN_FLIGHT = 100;
/** Longer than any upload ID S3 hands out. */
const MAX_S3_UPLOAD_ID = 1024;
/** Stills a Live Photo has, by content type: an iPhone takes HEIC, or JPEG. */
const LIVE_PHOTO_STILLS = new Set(['image/heic', 'image/heif', 'image/jpeg']);
/** A Live Photo's video is always a MOV. */
const LIVE_PHOTO_MOTION = 'video/quicktime';

/**
 * Uploads from the web app, into an album or only their uploader's library (see the contracts' uploads routes). Bytes go straight from
 * the browser to the incoming bucket, and so does every other request to S3: this only signs them
 * and keeps track. Once a file is all up, `complete` queues its promotion, which checks it, moves it
 * into the originals bucket and makes it an item (or finds the uploader or the album has it already).
 */
@Injectable()
export class UploadsService {
  private readonly storage: UploadStorageConfig;
  private readonly uploadsWithoutAlbum: boolean;

  constructor(
    private readonly uploads: UploadsStore,
    private readonly albums: AlbumsStore,
    private readonly events: AlbumEvents,
    @Inject(PHOTOS_LIBRARY_QUEUE_CONFIG.promote.queueName)
    private readonly promoteQueue: PromoteQueue,
    @InjectPhotosLibraryConfig()
    { uploadSigning, buckets, uploadsWithoutAlbum }: PhotosLibraryConfig,
  ) {
    this.storage = {
      ...uploadSigning,
      endpoint: uploadSigning.endpoint.replace(/\/+$/, ''),
      bucket: buckets.incoming,
    };
    this.uploadsWithoutAlbum = uploadsWithoutAlbum ?? false;
  }

  /**
   * Starts uploading a file, into an album if the body has one: a single PUT's URL, or for a big file the URL that
   * creates a multipart upload. A single PUT's file that the album or the uploader already has isn't
   * sent: it's a duplicate, or their item is added to the album, at once. Without an album, only the
   * uploader's own counts, and it's a duplicate.
   * A Live Photo's still brings its video (`motion`), which gets a PUT of its own.
   *
   * `saved` runs as the upload is saved, for an app to note what else it's for (see `uploadPlaced`).
   */
  public async start(
    uploaderId: string,
    body: StartUploadBody,
    saved?: UploadSaved,
  ): Promise<StartedUpload> {
    const { albumId } = body;
    if (albumId === undefined) {
      if (!this.uploadsWithoutAlbum) {
        throw new AlbumApiError(400, 'no_album', 'Choose an album');
      }
    } else if (!(await this.albums.get(albumId, uploaderId))) {
      throw new AlbumApiError(404, 'not_found', 'No such album');
    }

    const fileName = cleanFileName(body.fileName);
    const format = fileName === null ? undefined : uploadFormat(fileName);
    if (fileName === null || !format) {
      throw new AlbumApiError(400, 'unsupported_file', 'Not a photo or video');
    }
    if (!Number.isSafeInteger(body.sizeBytes) || body.sizeBytes <= 0) {
      throw new AlbumApiError(400, 'empty_file', 'The file is empty');
    }
    if (body.sizeBytes > MAX_UPLOAD_BYTES) {
      throw new AlbumApiError(413, 'too_large', 'The file is too big', {
        maxBytes: MAX_UPLOAD_BYTES,
      });
    }
    const partCount = partCountFor(body.sizeBytes);
    const { checksumCrc64nvme } = body;
    if (
      partCount === null &&
      (checksumCrc64nvme === undefined || !isCrc64nvme(checksumCrc64nvme))
    ) {
      throw new AlbumApiError(400, 'bad_checksum', 'The checksum is missing');
    }
    const motion = body.motion && {
      ...checkMotion(body.motion, format.contentType),
      incomingKey: randomUUID(),
    };

    const key = randomUUID();
    const { contentType } = format;
    const values = {
      albumId,
      uploaderId,
      fileName,
      kind: format.kind,
      contentType,
      sizeBytes: body.sizeBytes,
      lastModified: plausibleTime(body.lastModified),
      sidecarTakenAt: plausibleTime(body.sidecarTakenAt),
      incomingBucket: this.storage.bucket,
      incomingKey: key,
      partCount,
    };

    // A single PUT's checksum is the whole file's, so one that's here already needn't be sent at
    // all. Promoting still checks, for copies started at once (and multipart uploads, whose
    // whole-file checksum only S3 knows). A Live Photo is its still: if that's here already, its
    // video isn't sent either.
    if (partCount === null && checksumCrc64nvme !== undefined) {
      const known = await this.uploads.createKnown(
        values,
        { checksumCrc64nvme, sizeBytes: body.sizeBytes },
        saved,
      );
      if (known) {
        const { uploadId, itemId, changed } = known;
        if (changed && albumId !== undefined) {
          this.events.albumChanged(albumId);
          this.events.albumsChanged(albumId);
          this.events.uploadsChanged(uploaderId, [uploadId]);
        }
        return { uploadId, mode: 'duplicate', duplicateOf: itemId };
      }
    }

    if ((await this.uploads.countUploading(uploaderId)) >= MAX_IN_FLIGHT) {
      throw new AlbumApiError(
        429,
        'too_many_uploads',
        'Too many uploads at once',
      );
    }

    const uploadId = await this.uploads.create(
      {
        ...values,
        ...(motion
          ? {
              motionFileName: motion.fileName,
              motionSizeBytes: motion.sizeBytes,
              motionChecksumCrc64nvme: motion.checksumCrc64nvme,
              motionIncomingKey: motion.incomingKey,
            }
          : {}),
      },
      saved,
    );
    const motionPut = motion
      ? {
          motion: await presignUpload(this.storage, motion.incomingKey, {
            kind: 'put',
            contentType: LIVE_PHOTO_MOTION,
            sizeBytes: motion.sizeBytes,
            checksumCrc64nvme: motion.checksumCrc64nvme,
          }),
        }
      : {};

    if (partCount === null) {
      const put = await presignUpload(this.storage, key, {
        kind: 'put',
        contentType,
        sizeBytes: body.sizeBytes,
        // Checked above.
        checksumCrc64nvme: checksumCrc64nvme ?? '',
      });
      return {
        uploadId,
        mode: 'single',
        url: put.url,
        headers: put.headers,
        ...motionPut,
      };
    }
    const create = await presignUpload(this.storage, key, {
      kind: 'create',
      contentType,
    });
    return {
      uploadId,
      mode: 'multipart',
      partSize: PART_BYTES,
      partCount,
      createUrl: create.url,
      createHeaders: create.headers,
      ...motionPut,
    };
  }

  /**
   * URLs for some of a multipart upload's parts, each signed for its exact size and checksum, and
   * the one that completes it. The first call saves `s3UploadId`; later ones must send the same.
   */
  public async signParts(
    uploaderId: string,
    uploadId: string,
    body: {
      s3UploadId: string;
      parts: { partNumber: number; checksumCrc64nvme: string }[];
    },
  ) {
    const upload = await this.own(uploaderId, uploadId);
    const { partCount } = upload;
    if (upload.status !== 'uploading' || partCount === null) {
      throw new AlbumApiError(409, 'not_uploading', 'The upload is over');
    }
    if (body.s3UploadId === '' || body.s3UploadId.length > MAX_S3_UPLOAD_ID) {
      throw new AlbumApiError(400, 'not_started', 'No upload ID');
    }
    const saved =
      upload.s3UploadId ??
      (await this.uploads.setS3UploadId(upload.id, body.s3UploadId));
    if (saved !== body.s3UploadId) {
      throw new AlbumApiError(409, 'bad_upload', "That's another upload");
    }
    const { parts } = body;
    if (
      parts.some(
        ({ partNumber: n }) => !Number.isInteger(n) || n < 1 || n > partCount,
      )
    ) {
      throw new AlbumApiError(400, 'bad_part', 'No such part');
    }
    if (
      parts.some(({ checksumCrc64nvme }) => !isCrc64nvme(checksumCrc64nvme))
    ) {
      throw new AlbumApiError(400, 'bad_checksum', 'A checksum is wrong');
    }

    const key = upload.incomingKey;
    return {
      parts: await Promise.all(
        parts.map(async ({ partNumber, checksumCrc64nvme }) => ({
          partNumber,
          ...(await presignUpload(this.storage, key, {
            kind: 'part',
            uploadId: saved,
            partNumber,
            sizeBytes: partBytes(upload.sizeBytes, partNumber),
            checksumCrc64nvme,
          })),
        })),
      ),
      completeUrl: (
        await presignUpload(this.storage, key, {
          kind: 'complete',
          uploadId: saved,
        })
      ).url,
    };
  }

  /**
   * Says a file is all up, and queues its promotion. Calling it again once it's worked queues it
   * again, which does nothing while the first is around.
   */
  public async complete(uploaderId: string, uploadId: string): Promise<void> {
    const upload = await this.own(uploaderId, uploadId);
    if (upload.status === 'uploading') {
      if (upload.partCount !== null && !upload.s3UploadId) {
        throw new AlbumApiError(409, 'not_started', 'No parts were sent');
      }
      await this.uploads.move(upload.id, 'uploading', 'uploaded');
      this.events.uploadsChanged(uploaderId, [upload.id]);
    } else if (upload.status !== 'uploaded') {
      if (upload.status === 'done' || upload.status === 'duplicate') return;
      throw new AlbumApiError(409, 'not_uploading', 'The upload is over');
    }
    await this.queuePromote([upload.id]);
  }

  /**
   * Gives up on an upload that's still going. For a multipart upload, returns the URL that aborts it
   * in S3, for the browser to DELETE (best effort: the incoming bucket aborts it anyway).
   */
  public async abort(
    uploaderId: string,
    uploadId: string,
    s3UploadIdArg: string | undefined,
  ): Promise<{ abortUrl: string | null }> {
    const upload = await this.own(uploaderId, uploadId);
    if (['uploaded', 'done', 'duplicate'].includes(upload.status)) {
      return { abortUrl: null };
    }
    if (await this.uploads.move(upload.id, 'uploading', 'aborted')) {
      this.events.uploadsChanged(uploaderId, [upload.id]);
    }
    const s3UploadId =
      upload.partCount === null ? null : (upload.s3UploadId ?? s3UploadIdArg);
    if (!s3UploadId || s3UploadId.length > MAX_S3_UPLOAD_ID) {
      return { abortUrl: null };
    }
    const signed = await presignUpload(this.storage, upload.incomingKey, {
      kind: 'abort',
      uploadId: s3UploadId,
    });
    return { abortUrl: signed.url };
  }

  /** Where the caller's uploads are. Others' uploads, and IDs that aren't uploads, are left out. */
  public async statuses(
    uploaderId: string,
    uploadIds: string[],
  ): Promise<UploadStatus[]> {
    const rows = await this.uploads.withItems(uploaderId, uploadIds);
    return rows.map(statusOf);
  }

  /** Queues promotions; each job's ID is its upload's, so one already queued isn't again. */
  public async queuePromote(uploadIds: string[]): Promise<void> {
    if (uploadIds.length === 0) return;
    await this.promoteQueue.addBulk(
      uploadIds.map((uploadId) => ({
        name: PHOTOS_LIBRARY_QUEUE_CONFIG.promote.jobName,
        data: { uploadId },
        opts: { jobId: `upload-${uploadId}` },
      })),
    );
  }

  private async own(uploaderId: string, uploadId: string): Promise<UploadRow> {
    const upload = await this.uploads.getOwn(uploadId, uploaderId);
    if (!upload) throw new AlbumApiError(404, 'not_found', 'No such upload');
    return upload;
  }
}

export function statusOf({
  upload,
  item,
  jobError,
}: UploadWithItem): UploadStatus {
  const uploadId = upload.id;
  switch (upload.status) {
    case 'uploading':
      return { uploadId, state: 'uploading' };
    case 'uploaded':
      return { uploadId, state: 'processing' };
    case 'aborted':
      return { uploadId, state: 'aborted' };
    case 'duplicate':
      return {
        uploadId,
        state: 'duplicate',
        duplicateOf: upload.duplicateOfItemId,
      };
    case 'failed':
      return {
        uploadId,
        state: 'failed',
        stage: 'upload',
        error: upload.error ?? 'Upload failed',
      };
    case 'done':
      if (!item) {
        return { uploadId, state: 'failed', stage: 'upload', error: 'Removed' };
      }
      if (item.status === 'ready') return { uploadId, state: 'ready' };
      if (item.status === 'failed') {
        return {
          uploadId,
          state: 'failed',
          stage: 'processing',
          error: jobError ?? 'Processing failed',
        };
      }
      return { uploadId, state: 'processing' };
  }
}

/**
 * A Live Photo's video, if it can go with a still of `stillContentType`: a MOV, small enough for one
 * PUT, with its checksum. Whether it's really the still's video is for promoting to check.
 */
function checkMotion(
  motion: NonNullable<StartUploadBody['motion']>,
  stillContentType: string,
): { fileName: string; sizeBytes: number; checksumCrc64nvme: string } {
  const bad = (message: string) =>
    new AlbumApiError(400, 'bad_motion', message);
  if (!LIVE_PHOTO_STILLS.has(stillContentType)) {
    throw bad('Only a HEIC or JPEG photo can have a Live Photo video');
  }
  const fileName = cleanFileName(motion.fileName);
  if (
    fileName === null ||
    uploadFormat(fileName)?.contentType !== LIVE_PHOTO_MOTION
  ) {
    throw bad('A Live Photo video is a MOV');
  }
  const { sizeBytes, checksumCrc64nvme } = motion;
  if (
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > MAX_MOTION_BYTES
  ) {
    throw bad('The Live Photo video is empty or too big');
  }
  if (!isCrc64nvme(checksumCrc64nvme)) {
    throw bad("The Live Photo video's checksum is missing");
  }
  return { fileName, sizeBytes, checksumCrc64nvme };
}

/** A time the browser sent, if it's a time at all (after 1990, and not in the future). */
function plausibleTime(time: number | undefined): Date | null {
  if (time === undefined || !Number.isFinite(time)) return null;
  return time > Date.UTC(1990, 0, 1) && time < Date.now() + 24 * 60 * 60 * 1000
    ? new Date(time)
    : null;
}
