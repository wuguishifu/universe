import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';
import { api } from '@platform/convex-contracts';

import { EnvironmentService } from '../../config/environment';
import { JANKTM_QUEUE_CONFIG, type JanktmJob } from '../../queues/queue';
import { BackupService } from '../backups/backup.service';
import { ConvexService } from '../common/convex.service';
import { mediaFormat } from '../media/media-format';
import { ProcessingService } from '../processing/processing.service';

import { MetadataService } from './metadata.service';
import { attachmentDisposition, uploadedOriginalKey } from './upload-objects';

/**
 * Moves an upload into the originals bucket and makes it an item: reads its metadata, has Convex
 * add it to its album, and queues its processing and its backup. Convex makes it a duplicate
 * instead, with nothing to queue, if its album already has the file: by the CRC64NVME Garage
 * checked the browser's upload against (and kept through the copy).
 * Every step can be redone, so a retry starts over; the incoming object goes last.
 */
@UniverseProcessor(JANKTM_QUEUE_CONFIG, 'promote', { concurrency: 4 })
export class PromoteUploadProcessor extends WorkerHost {
  private readonly logger = new Logger(PromoteUploadProcessor.name);

  constructor(
    private readonly s3: S3Service,
    private readonly convex: ConvexService,
    private readonly metadata: MetadataService,
    private readonly processing: ProcessingService,
    private readonly backups: BackupService,
    private readonly environmentService: EnvironmentService,
  ) {
    super();
  }

  override async process(job: JanktmJob<'promote'>): Promise<void> {
    const upload = job.data;
    try {
      await this.promote(job);
    } catch (error) {
      const final =
        error instanceof UnrecoverableError ||
        job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (final) {
        const message = messageOf(error);
        this.logger.warn(`Upload ${upload.uploadId} failed: ${message}`);
        // Best effort: the job's own error is what it fails with. If this doesn't get through, the
        // upload stays `uploaded` and the watcher queues it again once this job is cleaned up.
        await this.convex
          .mutation(api.album.uploads.failUpload, {
            uploadId: upload.uploadId,
            error: message,
          })
          .catch((failError: unknown) =>
            this.logger.error(
              `Couldn't fail upload ${upload.uploadId}: ${messageOf(failError)}`,
            ),
          );
      }
      throw error;
    }
  }

  private async promote(job: JanktmJob<'promote'>): Promise<void> {
    const upload = job.data;
    const format = mediaFormat(upload.fileName);
    if (!format) {
      throw new UnrecoverableError(`Not a media file: ${upload.fileName}`);
    }

    const incoming = await this.s3.headObject(upload.incoming);
    if (!incoming) {
      throw new UnrecoverableError("The file never arrived, or it's expired");
    }
    if (incoming.sizeBytes !== upload.sizeBytes) {
      // Garage enforces signed sizes, so this would be a bug: don't keep what it is.
      await this.deleteIncoming(upload.incoming);
      throw new UnrecoverableError(
        `Expected ${upload.sizeBytes} bytes, got ${incoming.sizeBytes}`,
      );
    }

    const original = {
      bucket: this.environmentService.environment.albumOriginalsBucket,
      key: uploadedOriginalKey(upload),
    };
    await this.s3.copyObject({
      from: upload.incoming,
      to: original,
      contentType: upload.contentType,
      contentDisposition: attachmentDisposition(upload.fileName),
    });
    const copied = await this.s3.headObject(original);
    if (!copied) throw new Error(`The copy at ${original.key} isn't there`);

    const stored = {
      ...original,
      etag: copied.etag,
      sizeBytes: copied.sizeBytes,
    };
    const checksumCrc64nvme =
      copied.checksumCrc64nvme ?? incoming.checksumCrc64nvme;
    if (!checksumCrc64nvme) {
      // Only an upload started before uploads were checksummed: it can't be checked for copies.
      this.logger.warn(`Upload ${upload.uploadId} has no CRC64NVME`);
    }
    const { media, takenAt, takenAtSource, warning } = await this.metadata.read(
      {
        albumName: upload.albumName,
        fileName: upload.fileName,
        kind: upload.kind,
        format,
        original: stored,
        lastModified: upload.lastModified ?? undefined,
      },
    );
    if (warning) {
      this.logger.warn(`Upload ${upload.uploadId} metadata: ${warning}`);
    }

    const { toQueue, toBackup } = await this.convex.mutation(
      api.album.uploads.addItem,
      {
        uploadId: upload.uploadId,
        original: stored,
        checksumCrc64nvme,
        media,
        takenAt,
        takenAtSource,
      },
    );
    await this.processing.enqueue(toQueue);
    // If this throws, the job is retried and Convex hands the backup out again.
    await this.backups.enqueue(toBackup);
    await this.deleteIncoming(upload.incoming);
  }

  private async deleteIncoming(location: {
    bucket: string;
    key: string;
  }): Promise<void> {
    await this.s3.deleteObjects({
      bucket: location.bucket,
      keys: [location.key],
    });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
