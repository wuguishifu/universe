import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';

import { BackupService } from '../backups/backup.service';
import { AlbumEvents } from '../common/album-events.service';
import { InjectPhotosLibraryConfig, type PhotosLibraryConfig } from '../config';
import { mediaFormat } from '../media/media-format';
import { ProcessingService } from '../processing/processing.service';
import { PHOTOS_LIBRARY_QUEUE_CONFIG, type PhotosLibraryJob } from '../queue';
import type { UploadRow } from '../store/db';
import { type AddedItem, UploadsStore } from '../store/uploads.store';

import { MetadataService } from './metadata.service';
import { attachmentDisposition, uploadedOriginalKey } from './upload-objects';

type Location = { bucket: string; key: string };

/** Where an upload's files are: the still or video, and a Live Photo's video too. */
type UploadObjects = { incoming: Location[]; originals: Location[] };

/**
 * Moves an upload into the originals bucket and makes it an item: reads its metadata, adds it to its
 * album if it has one, and queues its processing and its backup. If its album already has the file (by the
 * CRC64NVME S3 checked the browser's upload against, and kept through the copy), the upload is a
 * duplicate instead, and both its copies go. They do too if only the uploader has it: that item is
 * added to the album, or without one, the upload is a duplicate of it. Every step can be redone: a retry starts over, or once the upload is an item
 * or a duplicate, finishes what's left. The incoming objects go last.
 *
 * A Live Photo's video moves with its still, and only if Apple gave both the same content
 * identifier: the client pairs them by it, and a pair that doesn't match fails the upload.
 */
@UniverseProcessor(PHOTOS_LIBRARY_QUEUE_CONFIG, 'promote', { concurrency: 4 })
export class PromoteUploadProcessor extends WorkerHost {
  private readonly logger = new Logger(PromoteUploadProcessor.name);

  constructor(
    private readonly s3: S3Service,
    private readonly uploads: UploadsStore,
    private readonly metadata: MetadataService,
    private readonly processing: ProcessingService,
    private readonly backups: BackupService,
    private readonly events: AlbumEvents,
    @InjectPhotosLibraryConfig() private readonly config: PhotosLibraryConfig,
  ) {
    super();
  }

  override async process(job: PhotosLibraryJob<'promote'>): Promise<void> {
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
   * Fails the upload, and deletes what it left in storage: its copies in the originals bucket (if
   * it got that far) and the incoming objects. Only an upload still waiting is failed, and no item
   * has its copies, whose keys are the upload's own.
   */
  private async giveUp(uploadId: string, message: string): Promise<void> {
    const failed = await this.uploads.failUpload(uploadId, message);
    if (!failed) return;
    this.events.uploadsChanged(failed.uploaderId, [uploadId]);
    const objects = this.objectsOf(failed);
    await this.deleteAll(objects.originals);
    await this.deleteAll(objects.incoming);
  }

  private async promote(uploadId: string): Promise<void> {
    const upload = await this.uploads.toPromote(uploadId);
    // Given up on, or gone.
    if (!upload) return;
    const objects = this.objectsOf(upload);
    const incoming = { bucket: upload.incomingBucket, key: upload.incomingKey };
    const original = this.originalOf(upload, upload.fileName);
    if (upload.status !== 'uploaded') {
      // A retry after the upload was taken: finish what the last try didn't.
      const resumed = await this.uploads.resume(uploadId);
      if (resumed) await this.finish(uploadId, resumed, objects);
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
      await this.deleteAll([incoming]);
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
      // Every upload is signed with one, so S3 has it: without it, copies can't be told apart.
      throw new UnrecoverableError('S3 has no CRC64NVME for the file');
    }

    const stored = {
      ...original,
      etag: copied.etag,
      sizeBytes: copied.sizeBytes,
    };
    const motion = await this.moveMotion(upload);
    const { media, takenAt, takenAtSource, warning, contentIdentifiers } =
      await this.metadata.read({
        albumName: upload.albumTitle,
        fileName: upload.fileName,
        kind: upload.kind,
        format,
        original: stored,
        ...(motion ? { motion } : {}),
        lastModified: upload.lastModified?.getTime(),
        sidecarTakenAt: upload.sidecarTakenAt?.getTime(),
      });
    if (warning) this.logger.warn(`Upload ${uploadId} metadata: ${warning}`);
    if (motion) {
      // Unread isn't unpaired: try again, and fail it only if it never reads. The client paired
      // them by their IDs, so a missing one is a read that went wrong too.
      const { original: stillId, motion: motionId } = contentIdentifiers;
      if (warning || !stillId || !motionId) {
        throw new Error(
          `Couldn't read the Live Photo's IDs${warning ? `: ${warning}` : ''}`,
        );
      }
      if (stillId !== motionId) {
        throw new UnrecoverableError(
          "The Live Photo's photo and video don't go together",
        );
      }
    }

    const added = await this.uploads.addItem(uploadId, {
      original: stored,
      ...(motion ? { motion } : {}),
      checksumCrc64nvme,
      media,
      takenAt: new Date(takenAt),
      takenAtSource,
    });
    await this.finish(uploadId, added, objects);
  }

  /** Copies a Live Photo's video into the originals bucket, beside its still. Null for no video. */
  private async moveMotion(upload: UploadRow): Promise<{
    bucket: string;
    key: string;
    etag: string;
    sizeBytes: number;
  } | null> {
    const { motionIncomingKey, motionFileName, motionSizeBytes } = upload;
    if (!motionIncomingKey || !motionFileName || motionSizeBytes === null) {
      return null;
    }
    const incoming = { bucket: upload.incomingBucket, key: motionIncomingKey };
    const head = await this.s3.headObject(incoming);
    if (!head) {
      throw new UnrecoverableError(
        "The Live Photo's video never arrived, or it's expired",
      );
    }
    if (head.sizeBytes !== motionSizeBytes) {
      // S3 enforces signed sizes, so this would be a bug: don't keep what it is.
      await this.deleteAll([incoming]);
      throw new UnrecoverableError(
        `Expected a ${motionSizeBytes}-byte video, got ${head.sizeBytes}`,
      );
    }
    const original = this.originalOf(upload, motionFileName);
    await this.s3.copyObject({
      from: incoming,
      to: original,
      contentType: 'video/quicktime',
      contentDisposition: attachmentDisposition(motionFileName),
    });
    const copied = await this.s3.headObject(original);
    if (!copied) throw new Error(`The copy at ${original.key} isn't there`);
    return { ...original, etag: copied.etag, sizeBytes: copied.sizeBytes };
  }

  /**
   * Queues a new item's processing and backup, or deletes a copy no item has, then the incoming
   * object. All of it can be redone, so a retry that finds the upload taken calls this again.
   */
  private async finish(
    uploadId: string,
    added: AddedItem,
    objects: UploadObjects,
  ): Promise<void> {
    if (added.outcome === 'item') {
      this.events.uploadsChanged(added.uploaderId, [uploadId]);
      await this.processing.enqueue(added.toQueue);
      // If this throws, the job is retried and finds the backup still to queue.
      await this.backups.enqueue(added.toBackup);
      const { bucket, key } = added.original;
      const isCopy = !objects.originals.some(
        (object) => object.bucket === bucket && object.key === key,
      );
      if (isCopy) {
        // The uploader had the file, so the album got that item, which may be listed already.
        if (added.albumId !== null) {
          this.events.albumChanged(added.albumId);
          this.events.albumsChanged(added.albumId);
        }
        await this.deleteAll(objects.originals);
      }
      await this.deleteAll(objects.incoming);
      return;
    }
    // A duplicate, or an upload failed or gone meanwhile: no item has the copies, whose keys are
    // the upload's own (its ID is in them), so they go too.
    await this.deleteAll(objects.originals);
    await this.deleteAll(objects.incoming);
    if (added.outcome === 'duplicate') {
      if (added.albumId !== null) {
        // The app may have put the album's item somewhere else in it (`uploadPlaced`).
        this.events.albumChanged(added.albumId);
        this.events.albumsChanged(added.albumId);
      }
      this.events.uploadsChanged(added.uploaderId, [uploadId]);
    }
  }

  /** Where a file of the upload goes in the originals bucket. */
  private originalOf(upload: UploadRow, fileName: string): Location {
    return {
      bucket: this.config.buckets.originals,
      key: uploadedOriginalKey({
        albumId: upload.albumId,
        uploadId: upload.id,
        fileName,
      }),
    };
  }

  private objectsOf(upload: UploadRow): UploadObjects {
    const objects: UploadObjects = {
      incoming: [{ bucket: upload.incomingBucket, key: upload.incomingKey }],
      originals: [this.originalOf(upload, upload.fileName)],
    };
    if (upload.motionIncomingKey && upload.motionFileName) {
      objects.incoming.push({
        bucket: upload.incomingBucket,
        key: upload.motionIncomingKey,
      });
      objects.originals.push(this.originalOf(upload, upload.motionFileName));
    }
    return objects;
  }

  private async deleteAll(locations: Location[]): Promise<void> {
    const byBucket = new Map<string, string[]>();
    for (const { bucket, key } of locations) {
      byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), key]);
    }
    for (const [bucket, keys] of byBucket) {
      await this.s3.deleteObjects({ bucket, keys });
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
