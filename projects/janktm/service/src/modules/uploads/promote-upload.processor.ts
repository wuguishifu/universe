import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';

import { EnvironmentService } from '../../config/environment';
import { JANKTM_QUEUE_CONFIG, type JanktmJob } from '../../queues/queue';
import { type AddedItem, UploadsStore } from '../../store/uploads.store';
import { BackupService } from '../backups/backup.service';
import { AlbumEvents } from '../common/album-events.service';
import { mediaFormat } from '../media/media-format';
import { ProcessingService } from '../processing/processing.service';

import { MetadataService } from './metadata.service';
import { attachmentDisposition, uploadedOriginalKey } from './upload-objects';

/**
 * Moves an upload into the originals bucket and makes it an item: reads its metadata, adds it to its
 * album, and queues its processing and its backup. If its album already has the file (by the
 * CRC64NVME S3 checked the browser's upload against, and kept through the copy), the upload is a
 * duplicate instead, and both its copies go. Every step can be redone: a retry starts over, or once
 * the upload is an item or a duplicate, finishes what's left. The incoming object goes last.
 */
@UniverseProcessor(JANKTM_QUEUE_CONFIG, 'promote', { concurrency: 4 })
export class PromoteUploadProcessor extends WorkerHost {
  private readonly logger = new Logger(PromoteUploadProcessor.name);

  constructor(
    private readonly s3: S3Service,
    private readonly uploads: UploadsStore,
    private readonly metadata: MetadataService,
    private readonly processing: ProcessingService,
    private readonly backups: BackupService,
    private readonly events: AlbumEvents,
    private readonly environmentService: EnvironmentService,
  ) {
    super();
  }

  override async process(job: JanktmJob<'promote'>): Promise<void> {
    const { uploadId } = job.data;
    try {
      await this.promote(uploadId);
    } catch (error) {
      const final =
        error instanceof UnrecoverableError ||
        job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (final) {
        const message = messageOf(error);
        this.logger.warn(`Upload ${uploadId} failed: ${message}`);
        // Best effort: the job's own error is what it fails with. If this doesn't get through, the
        // upload stays `uploaded` and upkeep queues it again once this job is cleaned up.
        await this.giveUp(uploadId, message).catch((failError: unknown) =>
          this.logger.error(
            `Couldn't fail upload ${uploadId}: ${messageOf(failError)}`,
          ),
        );
      }
      throw error;
    }
  }

  /**
   * Fails the upload, and deletes what it left in storage: its copy in the originals bucket (if
   * it got that far) and the incoming object. Only an upload still waiting is failed, and no item
   * has its copy, whose key is the upload's own.
   */
  private async giveUp(uploadId: string, message: string): Promise<void> {
    const failed = await this.uploads.failUpload(uploadId, message);
    if (!failed) return;
    this.events.uploadsChanged(failed.uploaderId, [uploadId]);
    await this.s3.deleteObjects({
      bucket: this.environmentService.environment.albumOriginalsBucket,
      keys: [
        uploadedOriginalKey({
          albumId: failed.albumId,
          uploadId: failed.id,
          fileName: failed.fileName,
        }),
      ],
    });
    await this.deleteIncoming({
      bucket: failed.incomingBucket,
      key: failed.incomingKey,
    });
  }

  private async promote(uploadId: string): Promise<void> {
    const upload = await this.uploads.toPromote(uploadId);
    // Given up on, or gone.
    if (!upload) return;
    const incoming = { bucket: upload.incomingBucket, key: upload.incomingKey };
    const original = {
      bucket: this.environmentService.environment.albumOriginalsBucket,
      key: uploadedOriginalKey({
        albumId: upload.albumId,
        uploadId: upload.id,
        fileName: upload.fileName,
      }),
    };
    if (upload.status !== 'uploaded') {
      // A retry after the upload was taken: finish what the last try didn't.
      const resumed = await this.uploads.resume(uploadId);
      if (resumed) await this.finish(uploadId, resumed, { incoming, original });
      return;
    }

    const format = mediaFormat(upload.fileName);
    if (!format) {
      throw new UnrecoverableError(`Not a media file: ${upload.fileName}`);
    }

    const head = await this.s3.headObject(incoming);
    if (!head) {
      throw new UnrecoverableError("The file never arrived, or it's expired");
    }
    if (head.sizeBytes !== upload.sizeBytes) {
      // S3 enforces signed sizes, so this would be a bug: don't keep what it is.
      await this.deleteIncoming(incoming);
      throw new UnrecoverableError(
        `Expected ${upload.sizeBytes} bytes, got ${head.sizeBytes}`,
      );
    }

    await this.s3.copyObject({
      from: incoming,
      to: original,
      contentType: upload.contentType,
      contentDisposition: attachmentDisposition(upload.fileName),
    });
    const copied = await this.s3.headObject(original);
    if (!copied) throw new Error(`The copy at ${original.key} isn't there`);
    const checksumCrc64nvme =
      copied.checksumCrc64nvme ?? head.checksumCrc64nvme;
    if (!checksumCrc64nvme) {
      // Every upload is signed with one, so S3 has it: without it, the album can't tell copies apart.
      throw new UnrecoverableError('S3 has no CRC64NVME for the file');
    }

    const stored = {
      ...original,
      etag: copied.etag,
      sizeBytes: copied.sizeBytes,
    };
    const { media, takenAt, takenAtSource, warning } = await this.metadata.read(
      {
        albumName: upload.albumTitle,
        fileName: upload.fileName,
        kind: upload.kind,
        format,
        original: stored,
        lastModified: upload.lastModified?.getTime(),
      },
    );
    if (warning) this.logger.warn(`Upload ${uploadId} metadata: ${warning}`);

    const added = await this.uploads.addItem(uploadId, {
      original: stored,
      checksumCrc64nvme,
      media,
      takenAt: new Date(takenAt),
      takenAtSource,
    });
    await this.finish(uploadId, added, { incoming, original });
  }

  /**
   * Queues a new item's processing and backup, or deletes a duplicate's copy, then the incoming
   * object. All of it can be redone, so a retry that finds the upload taken calls this again.
   */
  private async finish(
    uploadId: string,
    added: AddedItem,
    {
      incoming,
      original,
    }: {
      incoming: { bucket: string; key: string };
      original: { bucket: string; key: string };
    },
  ): Promise<void> {
    if (added.outcome === 'item') {
      this.events.uploadsChanged(added.uploaderId, [uploadId]);
      await this.processing.enqueue(added.toQueue);
      // If this throws, the job is retried and finds the backup still to queue.
      await this.backups.enqueue(added.toBackup);
      await this.deleteIncoming(incoming);
      return;
    }
    // A duplicate, or an upload failed or gone meanwhile: no item has the copy, whose key is the
    // upload's own (its ID is in it), so it goes too.
    await this.s3.deleteObjects({
      bucket: original.bucket,
      keys: [original.key],
    });
    await this.deleteIncoming(incoming);
    if (added.outcome === 'duplicate') {
      this.events.uploadsChanged(added.uploaderId, [uploadId]);
    }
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
