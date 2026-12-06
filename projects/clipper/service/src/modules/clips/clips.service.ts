import { Injectable } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { api } from '@platform/convex-contracts';
import {
  type CreateClip,
  createRawS3Key,
  RAW,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import { ConvexService } from '../common/convex.service';

/** Long enough for a few GB on a slow uplink. */
const RAW_UPLOAD_URL_TTL_SEC = 6 * 60 * 60;

@Injectable()
export class ClipsService {
  constructor(
    private readonly convex: ConvexService,
    private readonly s3: S3Service,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * A clip for a recording (the same file again finds the clip it made), with a presigned PUT URL
   * for its original unless it's already uploaded.
   */
  async create(clip: CreateClip) {
    const { clipId } = await this.convex.mutation(
      api.clipper.pipeline.createClip,
      { clip },
    );
    const bucket = this.environmentService.environment.clipperS3Bucket;
    const key = createRawS3Key(clipId);
    const base = { clipId, bucket, key, expiresInSec: RAW_UPLOAD_URL_TTL_SEC };
    // A partial upload never becomes an object, so one that's there is whole.
    const existing = await this.s3.headObject({ bucket, key });
    if (existing?.sizeBytes === clip.sizeBytes) return base;
    const uploadUrl = await this.s3.getSignedPutUrl({
      bucket,
      key,
      contentType: RAW.contentType,
      contentLength: clip.sizeBytes,
      expiresInSec: RAW_UPLOAD_URL_TTL_SEC,
    });
    return { ...base, uploadUrl };
  }
}
