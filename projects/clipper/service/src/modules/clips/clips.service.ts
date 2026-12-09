import { Injectable } from '@nestjs/common';

import { InjectS3, S3ChecksumMismatchError, S3Service } from '@libs/nest-s3';
import {
  type CreateClip,
  type ClipStatus,
  type CreatedClip,
  createRawS3Key,
  createRawThumbnailS3Key,
  RAW,
  rawPartBytes,
  rawPartCount,
  type SignedParts,
  type SignedThumbnail,
  type SignParts,
  type SignThumbnail,
  type UploadParts,
} from '@projects/clipper-contracts';

import type { Caller } from '../../auth/token-or-user.guard';
import { EnvironmentService, PUBLIC_S3_STORE } from '../../config/environment';
import { ClipsStore, type S3Object } from '../../store/clips.store';
import type { ClipRow as Clip } from '../../store/db';
import { OriginalsStore } from '../../store/originals.store';
import { isClipOriginal } from '../common/original';

/** A part URL lasts this long; the desktop asks for parts as it gets to them. */
const PART_URL_TTL_SEC = 60 * 60;

/** The desktop uploads the thumbnail right after asking for its URL. */
const THUMBNAIL_URL_TTL_SEC = 15 * 60;
const THUMBNAIL_CONTENT_TYPE = 'image/jpeg';

/**
 * A clip's original goes up as a multipart upload that clipper-service starts and completes, so
 * the desktop only PUTs parts, to URLs signed for the public S3 endpoint. S3's upload ID is kept on
 * the clip, and S3's list of parts is the truth about what's uploaded, so an upload
 * resumes from wherever it was cut off.
 */
@Injectable()
export class ClipsService {
  constructor(
    private readonly clips: ClipsStore,
    private readonly originals: OriginalsStore,
    private readonly s3: S3Service,
    @InjectS3(PUBLIC_S3_STORE) private readonly publicS3: S3Service,
    private readonly environmentService: EnvironmentService,
  ) {}

  /** The clip, if the caller can see it: a user only their own, the API token every clip. */
  async find(caller: Caller, clipId: string): Promise<Clip | null> {
    const clip = await this.clips.find(clipId);
    if (!clip) return null;
    if (caller.userId && clip.userId !== caller.userId) return null;
    return clip;
  }

  /** The clip as its owner sees it, with its pipeline's cuts. */
  async status(clip: Clip): Promise<ClipStatus | null> {
    const [status] = await this.clips.statuses([clip]);
    return status ?? null;
  }

  /** The user's latest clips, newest first, as `status` has them. */
  async recent(userId: string, limit: number): Promise<ClipStatus[]> {
    return await this.clips.recent(userId, limit);
  }

  /**
   * The user's clip for a recording (the same file again finds the clip it made), with its
   * original's upload started unless it's already uploaded.
   */
  async create(userId: string, input: CreateClip): Promise<CreatedClip> {
    const { clipId } = await this.clips.findOrCreate(userId, input);
    const clip = await this.clips.find(clipId);
    if (!clip) throw new Error(`Clip ${clipId} vanished`);
    const uploaded = await this.isUploaded(clip);
    if (!uploaded) await this.ensureUpload(clip);
    return { clipId, uploaded, ...layout(input.sizeBytes) };
  }

  async parts(clip: Clip): Promise<UploadParts | 'no_upload'> {
    const size = clip.sizeBytes;
    if (size === null) return 'no_upload';
    if (await this.isUploaded(clip)) {
      return { uploaded: true, ...layout(size), parts: [] };
    }
    const parts = await this.listParts(clip);
    if (!parts) return 'no_upload';
    return {
      uploaded: false,
      ...layout(size),
      parts: parts.map(({ partNumber, sizeBytes, checksumCrc64nvme }) => ({
        partNumber,
        sizeBytes,
        checksumCrc64nvme,
      })),
    };
  }

  async signParts(
    clip: Clip,
    { parts }: SignParts,
  ): Promise<SignedParts | 'no_upload' | { badPart: number }> {
    const size = clip.sizeBytes;
    const { uploadId } = clip;
    if (size === null || uploadId === null) return 'no_upload';
    const count = rawPartCount(size);
    const bad = parts.find((part) => part.partNumber > count);
    if (bad) return { badPart: bad.partNumber };
    const object = this.rawObject(clip);
    return {
      parts: await Promise.all(
        parts.map(async ({ partNumber, checksumCrc64nvme }) => ({
          partNumber,
          ...(await this.publicS3.getSignedUploadPartUrl({
            ...object,
            uploadId,
            partNumber,
            contentLength: rawPartBytes(size, partNumber),
            checksumCrc64nvme,
            expiresInSec: PART_URL_TTL_SEC,
          })),
        })),
      ),
      expiresInSec: PART_URL_TTL_SEC,
    };
  }

  /** A URL to PUT a JPEG frame of the original to, which completing the original records. */
  async signThumbnail(
    clip: Clip,
    { sizeBytes }: SignThumbnail,
  ): Promise<SignedThumbnail> {
    return {
      url: await this.publicS3.getSignedPutUrl({
        ...this.thumbnailObject(clip),
        contentType: THUMBNAIL_CONTENT_TYPE,
        contentLength: sizeBytes,
        expiresInSec: THUMBNAIL_URL_TTL_SEC,
      }),
      headers: { 'Content-Type': THUMBNAIL_CONTENT_TYPE },
      expiresInSec: THUMBNAIL_URL_TTL_SEC,
    };
  }

  /** Completes the original's upload once S3 has every part. Safe to retry. */
  async complete(
    clip: Clip,
  ): Promise<
    CreatedClip | 'no_upload' | 'checksum_mismatch' | { missingParts: number[] }
  > {
    const size = clip.sizeBytes;
    const checksum = clip.checksumCrc64nvme;
    if (size === null || checksum === null) return 'no_upload';
    const done = { clipId: clip.id, uploaded: true, ...layout(size) };
    const object = this.rawObject(clip);
    const raw = { ...object, sizeBytes: size };

    // Already completed (a retry, or a request that completed it but didn't get to say so).
    if (await this.isUploaded(clip)) {
      if (clip.uploadId) await this.endUpload(clip, clip.uploadId, raw);
      await this.recordThumbnail(clip);
      return done;
    }
    const parts = await this.listParts(clip);
    const { uploadId } = clip;
    if (!parts || !uploadId) return 'no_upload';
    const have = new Set(
      parts
        .filter(
          (part) => part.sizeBytes === rawPartBytes(size, part.partNumber),
        )
        .map((part) => part.partNumber),
    );
    const missingParts = Array.from(
      { length: rawPartCount(size) },
      (_, i) => i + 1,
    ).filter((n) => !have.has(n));
    if (missingParts.length > 0) return { missingParts };

    try {
      await this.s3.completeMultipartUpload({
        ...object,
        uploadId,
        parts,
        checksumCrc64nvme: checksum,
      });
    } catch (error) {
      if (error instanceof S3ChecksumMismatchError) {
        await this.abort(clip);
        return 'checksum_mismatch';
      }
      throw error;
    }
    await this.endUpload(clip, uploadId, raw);
    await this.recordThumbnail(clip);
    return done;
  }

  /** Records the original's thumbnail if the recorder uploaded one; it's fine without. */
  private async recordThumbnail(clip: Clip): Promise<void> {
    const thumbnail = this.thumbnailObject(clip);
    if (await this.s3.headObject(thumbnail)) {
      await this.originals.recordThumbnail(clip.id, thumbnail);
    }
  }

  /** Discards the original's upload, if one's going. */
  async abort(clip: Clip): Promise<void> {
    const { uploadId } = clip;
    if (!uploadId) return;
    await this.s3.abortMultipartUpload({ ...this.rawObject(clip), uploadId });
    await this.endUpload(clip, uploadId);
  }

  /** Whether the original is in S3 whole: its size, and its checksum where S3 has one. */
  async isUploaded(clip: Clip): Promise<boolean> {
    const head = await this.s3.headObject(this.rawObject(clip));
    return !!head && isClipOriginal(clip, head);
  }

  /** The upload going for the clip's original, started if there isn't one (or S3 lost it). */
  private async ensureUpload(clip: Clip): Promise<string> {
    if (clip.uploadId) {
      if (await this.listParts(clip)) return clip.uploadId;
    }
    const object = this.rawObject(clip);
    const started = await this.s3.createMultipartUpload({
      ...object,
      contentType: RAW.contentType,
    });
    const uploadId = await this.clips.startUpload(clip.id, started);
    // Another request started one first: use that, and drop this one.
    if (uploadId !== started) {
      await this.s3.abortMultipartUpload({ ...object, uploadId: started });
    }
    return uploadId;
  }

  /** The parts S3 has, or null if there's no upload (and then it's cleared from the clip). */
  private async listParts(clip: Clip) {
    const { uploadId } = clip;
    if (!uploadId) return null;
    const parts = await this.s3.listParts({
      ...this.rawObject(clip),
      uploadId,
    });
    if (!parts) await this.endUpload(clip, uploadId);
    return parts;
  }

  private async endUpload(clip: Clip, uploadId: string, raw?: S3Object) {
    await this.clips.endUpload(clip.id, uploadId, raw);
  }

  private thumbnailObject(clip: Clip) {
    return {
      bucket: this.environmentService.environment.clipperS3Bucket,
      key: createRawThumbnailS3Key(clip.id),
    };
  }

  private rawObject(clip: Clip) {
    return {
      bucket: this.environmentService.environment.clipperS3Bucket,
      key: createRawS3Key(clip.id),
    };
  }
}

function layout(sizeBytes: number) {
  return { partBytes: RAW.partBytes, partCount: rawPartCount(sizeBytes) };
}
