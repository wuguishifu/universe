import {
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';

import { type Readable } from 'node:stream';

import { EnvironmentService } from '../../config/environment';

export type StoredObject = {
  key: string;
  sizeBytes: number;
  lastModified: Date;
};

/** The bucket backups go to. */
@Injectable()
export class BackupStore implements OnModuleDestroy {
  public readonly bucket: string;
  private readonly client: S3Client;
  private readonly partSizeBytes: number;

  constructor(environmentService: EnvironmentService) {
    const env = environmentService.environment;
    this.bucket = env.backupS3Bucket;
    this.partSizeBytes = env.backupPartSizeBytes;
    this.client = new S3Client({
      endpoint: env.backupS3Endpoint,
      region: env.backupS3Region,
      credentials: {
        accessKeyId: env.backupS3AccessKeyId,
        secretAccessKey: env.backupS3SecretAccessKey,
      },
      forcePathStyle: env.backupS3ForcePathStyle,
      // Not every S3-compatible store accepts every checksum the SDK adds by default, so only send
      // one where the operation requires it. The dump's own SHA-256 goes in its manifest.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  onModuleDestroy() {
    this.client.destroy();
  }

  /**
   * Streams `body` to `key`, as one PUT or a multipart upload. If `body` errors, the upload fails
   * and its parts are aborted, so nothing is left at `key`.
   */
  public async upload(
    key: string,
    body: Readable,
    {
      contentType,
      metadata,
    }: { contentType: string; metadata: Record<string, string> },
  ): Promise<void> {
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: metadata,
      },
      partSize: this.partSizeBytes,
      queueSize: 3,
      leavePartsOnError: false,
    });
    await upload.done();
  }

  public async putJson(key: string, value: unknown): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: JSON.stringify(value, null, 2),
        ContentType: 'application/json',
      }),
    );
  }

  /** The parsed JSON at `key`, or null if there's nothing there. */
  public async getJson(key: string): Promise<unknown> {
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      const text = await object.Body?.transformToString('utf8');
      return text === undefined ? null : JSON.parse(text);
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  /** Every object in the bucket, including ones this service didn't write. */
  public async listAll(): Promise<StoredObject[]> {
    const objects: StoredObject[] = [];
    let continuationToken: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          ContinuationToken: continuationToken,
        }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key === undefined) continue;
        objects.push({
          key: object.Key,
          sizeBytes: object.Size ?? 0,
          lastModified: object.LastModified ?? new Date(0),
        });
      }
      continuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined;
    } while (continuationToken);
    return objects;
  }
}
