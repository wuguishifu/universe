import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { S3Service } from '@libs/nest-s3';

import { ProcessingStore } from '../../store/processing.store';
import { UploadsStore } from '../../store/uploads.store';
import { AlbumEvents } from '../common/album-events.service';

import { UploadsService } from './uploads.service';

/** Uploads finished this long ago without a promotion are queued again. */
const REQUEUE_AFTER_MS = 5 * 60 * 1000;
/** Unfinished uploads are given up on after this (the incoming bucket aborts their parts sooner). */
const EXPIRE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/** Replaced derivatives left this long (their delete after saving failed) are deleted again. */
const DELETE_AFTER_MS = 30 * 60 * 1000;
const BATCH = 500;

/**
 * The album's housekeeping, every few minutes. Writing to the database and queueing a job can't be
 * one step, so this catches what fell between: uploads `complete` marked but whose promotion never
 * got queued (or never ran), and derivatives whose delete failed.
 */
@Injectable()
export class UploadsUpkeep {
  private readonly logger = new Logger(UploadsUpkeep.name);

  constructor(
    private readonly uploads: UploadsStore,
    private readonly uploadsService: UploadsService,
    private readonly processing: ProcessingStore,
    private readonly s3: S3Service,
    private readonly events: AlbumEvents,
  ) {}

  @Interval(5 * 60 * 1000)
  public async run(): Promise<void> {
    for (const [name, step] of [
      ['requeue', () => this.requeueWaiting()],
      ['expire', () => this.expireStale()],
      ['delete', () => this.deletePending()],
    ] as const) {
      await step().catch((error: unknown) =>
        this.logger.error(
          `Upkeep (${name}) failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  private async requeueWaiting(): Promise<void> {
    const waiting = await this.uploads.waitingSince(
      new Date(Date.now() - REQUEUE_AFTER_MS),
      BATCH,
    );
    await this.uploadsService.queuePromote(waiting);
  }

  private async expireStale(): Promise<void> {
    const expired = await this.uploads.expire(
      new Date(Date.now() - EXPIRE_AFTER_MS),
    );
    const byUploader = new Map<string, string[]>();
    for (const { uploadId, uploaderId } of expired) {
      byUploader.set(uploaderId, [
        ...(byUploader.get(uploaderId) ?? []),
        uploadId,
      ]);
    }
    for (const [uploaderId, uploadIds] of byUploader) {
      this.events.uploadsChanged(uploaderId, uploadIds);
    }
  }

  private async deletePending(): Promise<void> {
    const pending = await this.processing.pendingDeletes(
      new Date(Date.now() - DELETE_AFTER_MS),
      BATCH,
    );
    const byBucket = new Map<string, string[]>();
    for (const { bucket, key } of pending) {
      byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), key]);
    }
    for (const [bucket, keys] of byBucket) {
      await this.s3.deleteObjects({ bucket, keys });
    }
    await this.processing.deleted(pending);
  }
}
