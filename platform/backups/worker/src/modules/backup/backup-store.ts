import {
  DeleteObjectCommand,
  HeadObjectCommand,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Injectable } from '@nestjs/common';

import { type Readable } from 'stream';

import { InjectS3, S3Service } from '@libs/nest-s3';

import { EnvironmentService } from '../../config/environment';

import { NotDeletedError } from './errors';
import { partSizeFor } from './parts';
import { type Uploaded, uploadWithChecksum, type UploadTarget } from './upload';

/** The name the backup store's `S3Service` is registered under. */
export const BACKUP_STORE = 'backup';

export type StoredCopy = {
  sizeBytes: number;
  versionId: string | null;
  /** Only set for an object uploaded with a CRC64NVME, as every backup is. */
  checksumCrc64nvme: string | null;
  storageClass: string;
};

/** The backup store (AWS): what's there, uploading to it and deleting from it. */
@Injectable()
export class BackupStore {
  constructor(
    @InjectS3(BACKUP_STORE) private readonly s3: S3Service,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * What's at `key` now, or null if nothing is. Works on objects in Glacier classes too: a HEAD
   * doesn't need them restored.
   *
   * Without `s3:ListBucket` on the bucket, S3 answers a missing key with 403 rather than 404, which
   * this can't tell from being refused.
   */
  public async head(bucket: string, key: string): Promise<StoredCopy | null> {
    try {
      const head = await this.s3.s3Client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
          ChecksumMode: 'ENABLED',
        }),
      );
      return {
        sizeBytes: head.ContentLength ?? 0,
        versionId: head.VersionId ?? null,
        // CRC64NVME is always over the whole object (S3 has no composite kind of it), and only
        // uploads made with one have it. Garage doesn't send ChecksumType, so it's not checked.
        checksumCrc64nvme: head.ChecksumCRC64NVME ?? null,
        // S3 leaves the header out for STANDARD.
        storageClass: head.StorageClass ?? 'STANDARD',
      };
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Deletes what's at `key`; nothing being there is fine.
   *
   * @throws NotDeletedError if the bucket is versioned. A delete there only hides the object behind
   * a marker, and it's stored and billed as before. S3 only says so in its answer, so the marker is
   * there by then; asking first would take another permission, only to catch a misconfigured bucket.
   */
  public async delete(bucket: string, key: string): Promise<void> {
    try {
      const { DeleteMarker: hidden } = await this.s3.s3Client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (hidden) throw new NotDeletedError(bucket, key);
    } catch (error) {
      // S3 counts a key that isn't there as deleted; other stores may not.
      if (error instanceof S3ServiceException && error.name === 'NoSuchKey') {
        return;
      }
      throw error;
    }
  }

  public async upload(
    body: Readable,
    target: Omit<UploadTarget, 'storageClass'>,
    sizeBytes: number,
    onProgress: (uploadedBytes: number) => void,
    expectedChecksumCrc64nvme?: string,
  ): Promise<Uploaded & { storageClass: string }> {
    const { backupStorageClass, backupPartSizeBytes, backupPartConcurrency } =
      this.environmentService.environment;
    const uploaded = await uploadWithChecksum(
      this.s3.s3Client,
      body,
      { ...target, storageClass: backupStorageClass },
      {
        partSizeBytes: partSizeFor(sizeBytes, backupPartSizeBytes),
        partConcurrency: backupPartConcurrency,
        onProgress,
        expectedChecksumCrc64nvme,
      },
    );
    return { ...uploaded, storageClass: backupStorageClass };
  }
}
