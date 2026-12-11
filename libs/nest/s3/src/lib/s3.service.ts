import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  NoSuchKey,
  NoSuchUpload,
  PutObjectCommand,
  PutObjectCommandOutput,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';

import { createWriteStream } from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

import { S3_CONFIG, S3Props } from './s3';

export class S3ObjectNotFoundError extends Error {}

/** Completing a multipart upload whose parts don't add up to the checksum given. */
export class S3ChecksumMismatchError extends Error {}

/** What S3 answers that with: Garage's InvalidDigest, AWS's BadDigest. */
const CHECKSUM_MISMATCH_ERRORS = new Set(['InvalidDigest', 'BadDigest']);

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

/** A part of a multipart upload, as ListParts gives it. */
export type UploadedPart = {
  partNumber: number;
  /** As S3 sends it, quotes included. */
  etag: string;
  sizeBytes: number;
  checksumCrc64nvme?: string;
};

/** A presigned request: its URL, and the headers that were signed into it, to send with it. */
export type SignedRequest = { url: string; headers: Record<string, string> };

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
   * otherwise. It downloads as a file (named `filename`, or its key), unless `inline` (to show it
   * in the page, as with `<img>`). `signingDate` signs it as of that time rather than now, so URLs
   * signed with the same date are identical and caches can reuse them; it's valid from then for
   * `expiresInSeconds`.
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
      filename,
      signingDate,
    }: {
      expiresInSeconds?: number;
      inline?: boolean;
      filename?: string;
      signingDate?: Date;
    } = {},
  ): Promise<string> {
    return getSignedUrl(
      this.s3Client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: inline
          ? 'inline'
          : attachment(filename ?? key),
      }),
      { expiresIn: expiresInSeconds, signingDate },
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
    ifMatch,
  }: {
    from: { bucket: string; key: string };
    to: { bucket: string; key: string };
    contentType: string;
    contentDisposition?: string;
    /** Copy only if `from`'s ETag is still this; otherwise S3 refuses (412 PreconditionFailed). */
    ifMatch?: string;
  }): Promise<void> {
    await this.s3Client.send(
      new CopyObjectCommand({
        Bucket: to.bucket,
        Key: to.key,
        CopySource: `${from.bucket}/${encodeURIComponent(from.key).replace(/%2F/g, '/')}`,
        MetadataDirective: 'REPLACE',
        ContentType: contentType,
        ContentDisposition: contentDisposition,
        CopySourceIfMatch: ifMatch,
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
      const { Errors: errors = [] } = await this.s3Client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      // S3 counts deleting a key that isn't there as done; some stores (Garage) say NoSuchKey.
      const Errors = errors.filter((error) => error.Code !== 'NoSuchKey');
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

  /**
   * Starts a multipart upload whose parts each carry a CRC64NVME, which S3 combines into the whole
   * object's (`FULL_OBJECT`) and checks against the one completing it gives. Returns S3's upload ID.
   */
  public async createMultipartUpload({
    bucket,
    key,
    contentType,
  }: {
    bucket: string;
    key: string;
    contentType: string;
  }): Promise<string> {
    const { UploadId } = await this.s3Client.send(
      new CreateMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
        ChecksumAlgorithm: 'CRC64NVME',
        ChecksumType: 'FULL_OBJECT',
      }),
    );
    if (!UploadId)
      throw new Error(`S3 gave no upload ID for s3://${bucket}/${key}`);
    return UploadId;
  }

  /** The parts uploaded so far, in order, or null if there's no such upload (completed, aborted). */
  public async listParts({
    bucket,
    key,
    uploadId,
  }: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<UploadedPart[] | null> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    try {
      do {
        const page = await this.s3Client.send(
          new ListPartsCommand({
            Bucket: bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          if (part.PartNumber === undefined) continue;
          parts.push({
            partNumber: part.PartNumber,
            etag: part.ETag ?? '',
            sizeBytes: part.Size ?? 0,
            ...(part.ChecksumCRC64NVME
              ? { checksumCrc64nvme: part.ChecksumCRC64NVME }
              : {}),
          });
        }
        marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
      } while (marker);
    } catch (error) {
      if (error instanceof NoSuchUpload || isStatus(error, 404)) return null;
      throw error;
    }
    return parts;
  }

  /**
   * A URL to PUT one part (1-based) of a multipart upload without credentials. It's signed for the
   * part's exact size and CRC64NVME, so the upload must send `headers` and exactly that many bytes,
   * and S3 refuses a body that doesn't match the checksum.
   */
  public async getSignedUploadPartUrl({
    bucket,
    key,
    uploadId,
    partNumber,
    contentLength,
    checksumCrc64nvme,
    expiresInSec,
  }: {
    bucket: string;
    key: string;
    uploadId: string;
    partNumber: number;
    contentLength: number;
    checksumCrc64nvme: string;
    expiresInSec: number;
  }): Promise<SignedRequest> {
    if (!this.uploadPresignClient) throw new Error('S3 is not configured');
    const url = await getSignedUrl(
      this.uploadPresignClient,
      new UploadPartCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ContentLength: contentLength,
        ChecksumCRC64NVME: checksumCrc64nvme,
      }),
      {
        expiresIn: expiresInSec,
        // A header the client has to send, rather than a query parameter S3 might not check.
        unhoistableHeaders: new Set(['x-amz-checksum-crc64nvme']),
      },
    );
    return { url, headers: { 'x-amz-checksum-crc64nvme': checksumCrc64nvme } };
  }

  /**
   * Completes a multipart upload from its parts, checked against the whole object's CRC64NVME.
   *
   * @throws S3ChecksumMismatchError if the parts don't add up to that checksum. The upload is left
   * as it was.
   */
  public async completeMultipartUpload({
    bucket,
    key,
    uploadId,
    parts,
    checksumCrc64nvme,
  }: {
    bucket: string;
    key: string;
    uploadId: string;
    parts: UploadedPart[];
    checksumCrc64nvme: string;
  }): Promise<void> {
    const command = new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      ChecksumCRC64NVME: checksumCrc64nvme,
      ChecksumType: 'FULL_OBJECT',
      MultipartUpload: {
        Parts: parts.map((part) => ({
          PartNumber: part.partNumber,
          ETag: part.etag,
          ChecksumCRC64NVME: part.checksumCrc64nvme,
        })),
      },
    });
    try {
      await this.s3Client.send(command);
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        CHECKSUM_MISMATCH_ERRORS.has(error.name)
      ) {
        throw new S3ChecksumMismatchError(
          `s3://${bucket}/${key}: the parts don't add up to ${checksumCrc64nvme}`,
        );
      }
      throw error;
    }
  }

  /** Discards a multipart upload and its parts. One that's already gone is fine. */
  public async abortMultipartUpload({
    bucket,
    key,
    uploadId,
  }: {
    bucket: string;
    key: string;
    uploadId: string;
  }): Promise<void> {
    try {
      await this.s3Client.send(
        new AbortMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
        }),
      );
    } catch (error) {
      if (error instanceof NoSuchUpload || isStatus(error, 404)) return;
      throw error;
    }
  }
}

function isStatus(error: unknown, status: number): boolean {
  return (
    error instanceof S3ServiceException &&
    error.$metadata.httpStatusCode === status
  );
}

/**
 * A Content-Disposition that saves as `filename`: a plain ASCII name for old clients, and the
 * name itself (RFC 6266's `filename*`) for the rest.
 */
function attachment(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
