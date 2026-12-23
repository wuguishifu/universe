import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  PutObjectCommand,
  type S3Client,
  type StorageClass,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';

import { ChecksumMismatchError } from './errors';
import { mapConcurrent, readAhead, readParts } from './parts';

const logger = new Logger('Upload');

export type UploadTarget = {
  bucket: string;
  key: string;
  storageClass: StorageClass;
  contentType?: string;
  contentDisposition?: string;
  /** `x-amz-meta-*`. Values must be ASCII. */
  metadata: Record<string, string>;
};

export type UploadOptions = {
  partSizeBytes: number;
  partConcurrency: number;
  /** Called as parts finish, with the bytes uploaded so far. */
  onProgress?: (uploadedBytes: number) => void;
  /**
   * What the whole object's CRC64NVME should be. If what's read isn't it, the upload stops with a
   * `ChecksumMismatchError` before the object is stored.
   */
  expectedChecksumCrc64nvme?: string;
};

export type Uploaded = {
  versionId: string | null;
  /** The whole object's CRC64NVME, base64. */
  checksumCrc64nvme: string;
  sizeBytes: number;
};

/**
 * Uploads `body` to `target` with a full-object CRC64NVME checksum computed as it streams by, so S3
 * refuses the object unless every byte arrived as read. Small objects are one PUT; larger ones a
 * multipart upload of `partSizeBytes` parts (aborted if anything fails, so no parts are left
 * behind to be billed).
 *
 * Holds about `partConcurrency + 1` parts in memory at once.
 */
export async function uploadWithChecksum(
  client: S3Client,
  body: AsyncIterable<Uint8Array>,
  target: UploadTarget,
  {
    partSizeBytes,
    partConcurrency,
    onProgress,
    expectedChecksumCrc64nvme,
  }: UploadOptions,
): Promise<Uploaded> {
  const parts = readParts(body, partSizeBytes);
  const check = (checksum: string) => {
    if (
      expectedChecksumCrc64nvme !== undefined &&
      checksum !== expectedChecksumCrc64nvme
    ) {
      throw new ChecksumMismatchError(expectedChecksumCrc64nvme, checksum);
    }
  };
  try {
    return await upload(
      client,
      parts,
      target,
      partConcurrency,
      onProgress,
      check,
    );
  } finally {
    // Closes the source if the upload stopped before reading all of it.
    await parts.return(undefined);
  }
}

async function upload(
  client: S3Client,
  parts: AsyncGenerator<Buffer>,
  target: UploadTarget,
  partConcurrency: number,
  onProgress: UploadOptions['onProgress'],
  /** Throws if the whole object's checksum isn't the one expected. */
  check: (checksum: string) => void,
): Promise<Uploaded> {
  const crc = new Crc64Nvme();
  // A second part means a multipart upload. Parts are only held in `ahead`, which `all` empties: a
  // variable here would keep its part in memory until the whole upload is done.
  const { ahead, all } = await readAhead(parts, 2);

  if (ahead.length < 2) {
    // `readParts` always yields at least one part.
    const onlyPart = ahead[0] ?? Buffer.alloc(0);
    crc.update(onlyPart);
    const checksum = await digest(crc);
    check(checksum);
    return await putSingle(client, onlyPart, target, checksum);
  }

  // Parts are checksummed in order as they're read, before they're queued, so the total is over the
  // object's bytes in order however the uploads interleave.
  async function* allParts(): AsyncGenerator<Buffer> {
    for await (const part of all) {
      crc.update(part);
      yield part;
    }
  }

  const { UploadId: uploadId } = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: target.bucket,
      Key: target.key,
      StorageClass: target.storageClass,
      ContentType: target.contentType,
      ContentDisposition: target.contentDisposition,
      Metadata: target.metadata,
      ChecksumAlgorithm: 'CRC64NVME',
      ChecksumType: 'FULL_OBJECT',
    }),
  );
  if (!uploadId) throw new Error('S3 started a multipart upload without an ID');

  try {
    let uploadedBytes = 0;
    const uploaded = await mapConcurrent(
      allParts(),
      partConcurrency,
      async (part, index) => {
        const partNumber = index + 1;
        // The SDK adds the part's own CRC64NVME, which S3 checks as the part arrives.
        const result = await client.send(
          new UploadPartCommand({
            Bucket: target.bucket,
            Key: target.key,
            UploadId: uploadId,
            PartNumber: partNumber,
            Body: part,
            ContentLength: part.length,
            ChecksumAlgorithm: 'CRC64NVME',
          }),
        );
        if (!result.ETag) throw new Error(`Part ${partNumber} has no ETag`);
        uploadedBytes += part.length;
        onProgress?.(uploadedBytes);
        return {
          PartNumber: partNumber,
          ETag: result.ETag,
          ChecksumCRC64NVME: result.ChecksumCRC64NVME,
          sizeBytes: part.length,
        };
      },
    );

    const checksum = await digest(crc);
    // Throwing here aborts the upload, so nothing that isn't the source is ever stored.
    check(checksum);
    const sizeBytes = uploaded.reduce((sum, part) => sum + part.sizeBytes, 0);
    const completed = await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: target.bucket,
        Key: target.key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: uploaded.map(({ PartNumber, ETag, ChecksumCRC64NVME }) => ({
            PartNumber,
            ETag,
            ChecksumCRC64NVME,
          })),
        },
        // S3 combines the parts' checksums into the whole object's and refuses to complete
        // unless it's this.
        ChecksumCRC64NVME: checksum,
        ChecksumType: 'FULL_OBJECT',
        MpuObjectSize: sizeBytes,
      }),
    );
    return {
      versionId: completed.VersionId ?? null,
      checksumCrc64nvme: confirmed(completed.ChecksumCRC64NVME, checksum),
      sizeBytes,
    };
  } catch (error) {
    await client
      .send(
        new AbortMultipartUploadCommand({
          Bucket: target.bucket,
          Key: target.key,
          UploadId: uploadId,
        }),
      )
      .catch((abortError: unknown) =>
        logger.warn(
          `Couldn't abort upload ${uploadId} of ${target.key}: ${String(abortError)}`,
        ),
      );
    throw error;
  }
}

async function putSingle(
  client: S3Client,
  part: Buffer,
  target: UploadTarget,
  checksum: string,
): Promise<Uploaded> {
  const put = await client.send(
    new PutObjectCommand({
      Bucket: target.bucket,
      Key: target.key,
      Body: part,
      ContentLength: part.length,
      StorageClass: target.storageClass,
      ContentType: target.contentType,
      ContentDisposition: target.contentDisposition,
      Metadata: target.metadata,
      // Sent as the checksum itself rather than left to the SDK, so it's the one computed here.
      ChecksumAlgorithm: 'CRC64NVME',
      ChecksumCRC64NVME: checksum,
    }),
  );
  return {
    versionId: put.VersionId ?? null,
    checksumCrc64nvme: confirmed(put.ChecksumCRC64NVME, checksum),
    sizeBytes: part.length,
  };
}

/** S3's checksum for what it stored, which must be the one computed while reading. */
function confirmed(stored: string | undefined, computed: string): string {
  if (stored !== undefined && stored !== computed) {
    throw new Error(
      `S3 stored CRC64NVME ${stored}, but the object read as ${computed}`,
    );
  }
  return computed;
}

async function digest(crc: Crc64Nvme): Promise<string> {
  return Buffer.from(await crc.digest()).toString('base64');
}
