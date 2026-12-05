import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  PutObjectCommandOutput,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';

import { createWriteStream } from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

import { S3_CONFIG, S3Props } from './s3';

export class S3ObjectNotFoundError extends Error {}

export type ListedS3Object = {
  key: string;
  /** As S3 sends it, quotes included. */
  etag: string;
  sizeBytes: number;
  lastModified?: Date;
};

/** What a HEAD says about an object. */
export type HeadS3Object = ListedS3Object & {
  /**
   * The whole object's CRC64NVME (base64), if it was stored with one: uploaded with the checksum,
   * or copied from an object that was.
   */
  checksumCrc64nvme?: string;
};

/** DeleteObjects' limit per request. */
const MAX_DELETE_KEYS = 1000;

@Injectable()
export class S3Service {
  private readonly client: S3Client | null;
  /**
   * For presigned uploads. The SDK otherwise signs a checksum of the (still empty) body into the
   * URL, so the real upload doesn't match it.
   */
  private readonly uploadPresignClient: S3Client | null;

  constructor(@Inject(S3_CONFIG) s3: S3Props | null) {
    const config = s3 && {
      endpoint: s3.endpoint,
      region: s3.region,
      credentials: {
        accessKeyId: s3.accessKeyId,
        secretAccessKey: s3.secretAccessKey,
      },
      forcePathStyle: s3.forcePathStyle,
      // Garage gives a multipart object's checksum (one over its parts' checksums) as if it were
      // the whole object's, so the SDK's default check fails every download of one ("Checksum
      // mismatch ... x-amz-checksum-crc32"). Only check when the operation requires it, unless
      // this store is one (AWS) whose checksums can be trusted.
      responseChecksumValidation: s3.strictChecksums
        ? ('WHEN_SUPPORTED' as const)
        : ('WHEN_REQUIRED' as const),
    };
    this.client = config ? new S3Client(config) : null;
    this.uploadPresignClient = config
      ? new S3Client({ ...config, requestChecksumCalculation: 'WHEN_REQUIRED' })
      : null;
  }

  public get isConfigured() {
    return this.client !== null;
  }

  /** The SDK client itself, for what this service doesn't wrap. */
  public get s3Client(): S3Client {
    if (!this.client) throw new Error('S3 is not configured');
    return this.client;
  }

  /**
   * An object's body as a stream, with its headers. Read it to the end or destroy it, or its
   * connection stays open.
   *
   * @throws S3ObjectNotFoundError if there's no such object.
   */
  public async getObjectStream({
    bucket,
    key,
  }: {
    bucket: string;
    key: string;
  }): Promise<{
    body: Readable;
    sizeBytes: number;
    etag: string;
    contentType?: string;
    contentDisposition?: string;
  }> {
    try {
      const object = await this.s3Client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (!(object.Body instanceof Readable)) {
        throw new Error('Unexpected S3 body type');
      }
      return {
        body: object.Body,
        sizeBytes: object.ContentLength ?? 0,
        etag: object.ETag ?? '',
        contentType: object.ContentType,
        contentDisposition: object.ContentDisposition,
      };
    } catch (error) {
      if (error instanceof NoSuchKey) {
        throw new S3ObjectNotFoundError(`s3://${bucket}/${key} does not exist`);
      }
      throw error;
    }
  }

  public async downloadToFile(bucket: string, key: string, path: string) {
    try {
      const { Body } = await this.s3Client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (!(Body instanceof Readable))
        throw new Error('Unexpected S3 body type');
      await pipeline(Body, createWriteStream(path));
    } catch (error) {
      if (error instanceof NoSuchKey) {
        throw new S3ObjectNotFoundError(`s3://${bucket}/${key} does not exist`);
      }
      throw error;
    }
  }

  /**
   * Bytes `start` to `end` (inclusive, like an HTTP Range) of an object, without downloading the
   * rest. Shorter if the object ends first, and empty if it ends before `start`.
   */
  public async getObjectRange({
    bucket,
    key,
    start,
    end,
  }: {
    bucket: string;
    key: string;
    start: number;
    end: number;
  }): Promise<Buffer> {
    try {
      const { Body } = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          Range: `bytes=${start}-${end}`,
        }),
      );
      if (!Body) return Buffer.alloc(0);
      return Buffer.from(await Body.transformToByteArray());
    } catch (error) {
      if (error instanceof NoSuchKey) {
        throw new S3ObjectNotFoundError(`s3://${bucket}/${key} does not exist`);
      }
      // 416: the range starts past the end of the object.
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 416
      ) {
        return Buffer.alloc(0);
      }
      throw error;
    }
  }

  public putObject({
    key,
    data,
    contentType,
    bucket,
  }: {
    key: string;
    data: string | Uint8Array | Buffer | Readable;
    contentType: string;
    bucket: string;
  }): Promise<PutObjectCommandOutput> {
    return this.s3Client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
      }),
    );
  }

  /**
   * A URL to GET one object without credentials, for 15 minutes unless `expiresInSeconds` says
   * otherwise. It downloads as a file, unless `inline` (to show it in the page, as with `<img>`).
   */
  public getSignedUrl(
    {
      key,
      bucket,
    }: {
      key: string;
      bucket: string;
    },
    {
      expiresInSeconds = 60 * 15,
      inline = false,
    }: { expiresInSeconds?: number; inline?: boolean } = {},
  ): Promise<string> {
    return getSignedUrl(
      this.s3Client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: inline
          ? 'inline'
          : `attachment; filename="${key}"`,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /**
   * A URL to upload one object with PUT, without credentials. The upload must send this
   * Content-Type and exactly this many bytes.
   */
  public getSignedPutUrl({
    key,
    bucket,
    contentType,
    contentLength,
    expiresInSec,
  }: {
    key: string;
    bucket: string;
    contentType: string;
    contentLength: number;
    expiresInSec: number;
  }): Promise<string> {
    if (!this.uploadPresignClient) throw new Error('S3 is not configured');
    return getSignedUrl(
      this.uploadPresignClient,
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: contentLength,
      }),
      { expiresIn: expiresInSec },
    );
  }

  public async exists({
    key,
    bucket,
  }: {
    key: string;
    bucket: string;
  }): Promise<boolean> {
    try {
      await this.s3Client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
        }),
      );

      return true;
    } catch (error) {
      return false;
    }
  }

  /** An object's size, ETag and stored checksum, or null if there's no such object. */
  public async headObject({
    bucket,
    key,
  }: {
    bucket: string;
    key: string;
  }): Promise<HeadS3Object | null> {
    try {
      const head = await this.s3Client.send(
        // A HEAD has no body to check, so this only asks for the stored checksum.
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
          ChecksumMode: 'ENABLED',
        }),
      );
      return {
        key,
        etag: head.ETag ?? '',
        sizeBytes: head.ContentLength ?? 0,
        lastModified: head.LastModified,
        ...(head.ChecksumCRC64NVME
          ? { checksumCrc64nvme: head.ChecksumCRC64NVME }
          : {}),
      };
    } catch (error) {
      // A HEAD's 404 has no body to say NoSuchKey with.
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
   * Copies an object within the store (Garage only links its data blocks), replacing its headers
   * with `contentType` and, if given, `contentDisposition`.
   */
  public async copyObject({
    from,
    to,
    contentType,
    contentDisposition,
  }: {
    from: { bucket: string; key: string };
    to: { bucket: string; key: string };
    contentType: string;
    contentDisposition?: string;
  }): Promise<void> {
    await this.s3Client.send(
      new CopyObjectCommand({
        Bucket: to.bucket,
        Key: to.key,
        CopySource: `${from.bucket}/${encodeURIComponent(from.key).replace(/%2F/g, '/')}`,
        MetadataDirective: 'REPLACE',
        ContentType: contentType,
        ContentDisposition: contentDisposition,
      }),
    );
  }

  /** Every object under `prefix` (or the whole bucket), a page of up to 1000 at a time. */
  public async *listObjects({
    bucket,
    prefix,
  }: {
    bucket: string;
    prefix?: string;
  }): AsyncGenerator<ListedS3Object[]> {
    let continuationToken: string | undefined;
    do {
      const page = await this.s3Client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      const objects: ListedS3Object[] = [];
      for (const object of page.Contents ?? []) {
        if (object.Key === undefined) continue;
        objects.push({
          key: object.Key,
          etag: object.ETag ?? '',
          sizeBytes: object.Size ?? 0,
          lastModified: object.LastModified,
        });
      }
      if (objects.length > 0) yield objects;
      continuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined;
    } while (continuationToken);
  }

  /**
   * Deletes `keys` (ones that don't exist are fine), 1000 per request.
   *
   * @throws if S3 couldn't delete some of them.
   */
  public async deleteObjects({
    bucket,
    keys,
  }: {
    bucket: string;
    keys: string[];
  }): Promise<void> {
    for (let i = 0; i < keys.length; i += MAX_DELETE_KEYS) {
      const chunk = keys.slice(i, i + MAX_DELETE_KEYS);
      const { Errors = [] } = await this.s3Client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      if (Errors.length > 0) {
        const [first] = Errors;
        throw new Error(
          `Couldn't delete ${Errors.length} objects from ${bucket}, e.g. ${first?.Key}: ${first?.Message}`,
        );
      }
    }
  }

  /** Deletes everything under `prefix`, which must be non-empty (this never empties a bucket). */
  public async deletePrefix({
    bucket,
    prefix,
  }: {
    bucket: string;
    prefix: string;
  }): Promise<number> {
    if (!prefix) throw new Error('deletePrefix needs a prefix');
    let deleted = 0;
    for await (const page of this.listObjects({ bucket, prefix })) {
      await this.deleteObjects({ bucket, keys: page.map((o) => o.key) });
      deleted += page.length;
    }
    return deleted;
  }
}
