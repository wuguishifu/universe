import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, lt, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  PHOTOS_LIBRARY_TAKEN_AT_SOURCES,
  PhotosLibrarySchema,
} from '@libs/photos-library-db-schema';

import {
  type BackupInput,
  derivativesFor,
  type JobInput,
  type MediaInfo,
} from '../common/album-types';
import { LibraryTables } from '../tables';

import { queueBackup, toBackupInput } from './backups.store';
import { isUuid, type ItemRow, type Tx, type UploadRow } from './db';
import { newJob, toJobInput } from './processing.store';

/** An upload and its item, if it has one, for `statuses`. */
export type UploadWithItem = {
  upload: UploadRow;
  item: Pick<ItemRow, 'id' | 'status'> | null;
  jobError: string | null;
};

/** What adding a moved upload to its album did. */
export type AddedItem =
  | {
      outcome: 'item';
      albumId: string;
      uploaderId: string;
      toQueue: JobInput[];
      toBackup: BackupInput[];
    }
  | { outcome: 'duplicate'; uploaderId: string; duplicateOf: string | null }
  /** The upload is gone, or isn't waiting to be promoted. */
  | { outcome: 'skipped' };

type StoredObject = {
  bucket: string;
  key: string;
  etag: string;
  sizeBytes: number;
};

export type NewItem = {
  original: StoredObject;
  /** A Live Photo's video. */
  motion?: StoredObject;
  checksumCrc64nvme: string;
  media: MediaInfo;
  takenAt: Date;
  takenAtSource: (typeof PHOTOS_LIBRARY_TAKEN_AT_SOURCES)[number];
};

@Injectable()
export class UploadsStore {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly t: LibraryTables,
  ) {}

  public async countUploading(uploaderId: string): Promise<number> {
    const { uploads } = this.t;
    const [counted] = await this.db
      .select({ n: count() })
      .from(uploads)
      .where(
        and(
          eq(uploads.uploaderId, uploaderId),
          eq(uploads.status, 'uploading'),
        ),
      );
    return counted?.n ?? 0;
  }

  /** The album's item with this checksum and size, if it has one (what `addItem` matches on). */
  public async findItem(
    albumId: string,
    checksumCrc64nvme: string,
    sizeBytes: number,
  ): Promise<string | null> {
    const { items } = this.t;
    const [item] = await this.db
      .select({ id: items.id })
      .from(items)
      .where(
        and(
          eq(items.albumId, albumId),
          eq(items.checksumCrc64nvme, checksumCrc64nvme),
          eq(items.originalSizeBytes, sizeBytes),
        ),
      );
    return item?.id ?? null;
  }

  /** Saves a new upload: `uploading`, or `duplicate` of an item the album already has. */
  public async create(
    values: Omit<
      PhotosLibrarySchema['uploads']['$inferInsert'],
      'id' | 'status' | 'duplicateOfItemId'
    > &
      (
        | { status?: 'uploading' }
        | { status: 'duplicate'; duplicateOfItemId: string }
      ),
  ): Promise<string> {
    const { uploads } = this.t;
    const [created] = await this.db
      .insert(uploads)
      .values(values)
      .returning({ id: uploads.id });
    if (!created) throw new Error("The upload wasn't saved");
    return created.id;
  }

  /** The upload, if it's `uploaderId`'s. */
  public async getOwn(
    uploadId: string,
    uploaderId: string,
  ): Promise<UploadRow | null> {
    if (!isUuid(uploadId)) return null;
    const { uploads, columns } = this.t;
    const [upload] = await this.db
      .select(columns.uploads)
      .from(uploads)
      .where(and(eq(uploads.id, uploadId), eq(uploads.uploaderId, uploaderId)));
    return upload ?? null;
  }

  /** Saves S3's ID for a multipart upload, once. Returns the one it has. */
  public async setS3UploadId(
    uploadId: string,
    s3UploadId: string,
  ): Promise<string | null> {
    const { uploads } = this.t;
    await this.db
      .update(uploads)
      .set({ s3UploadId, updatedAt: new Date() })
      .where(and(eq(uploads.id, uploadId), sql`${uploads.s3UploadId} is null`));
    const [upload] = await this.db
      .select({ s3UploadId: uploads.s3UploadId })
      .from(uploads)
      .where(eq(uploads.id, uploadId));
    return upload?.s3UploadId ?? null;
  }

  /** Moves an upload from one status to another; whether it was in `from`. */
  public async move(
    uploadId: string,
    from: UploadRow['status'],
    to: UploadRow['status'],
    error?: string,
  ): Promise<boolean> {
    const { uploads } = this.t;
    const moved = await this.db
      .update(uploads)
      .set({
        status: to,
        updatedAt: new Date(),
        ...(error === undefined ? {} : { error: error.slice(0, 1000) }),
      })
      .where(and(eq(uploads.id, uploadId), eq(uploads.status, from)))
      .returning({ id: uploads.id });
    return moved.length > 0;
  }

  /** `uploaderId`'s uploads of these, with their items. */
  public async withItems(
    uploaderId: string,
    uploadIds: string[],
  ): Promise<UploadWithItem[]> {
    const ids = uploadIds.filter(isUuid);
    if (ids.length === 0) return [];
    const { uploads, items, itemJobs, columns } = this.t;
    return await this.db
      .select({
        upload: columns.uploads,
        item: { id: items.id, status: items.status },
        jobError: itemJobs.error,
      })
      .from(uploads)
      .leftJoin(items, eq(items.id, uploads.itemId))
      .leftJoin(itemJobs, eq(itemJobs.itemId, items.id))
      .where(and(eq(uploads.uploaderId, uploaderId), inArray(uploads.id, ids)));
  }

  /**
   * An upload waiting to be promoted, or promoted already (a retry finishes what's left), with its
   * album's title. Null for anything else.
   */
  public async toPromote(
    uploadId: string,
  ): Promise<(UploadRow & { albumTitle: string }) | null> {
    if (!isUuid(uploadId)) return null;
    const { uploads, albums, columns } = this.t;
    const [row] = await this.db
      .select({ upload: columns.uploads, albumTitle: albums.title })
      .from(uploads)
      .innerJoin(albums, eq(albums.id, uploads.albumId))
      .where(
        and(
          eq(uploads.id, uploadId),
          inArray(uploads.status, ['uploaded', 'done', 'duplicate']),
        ),
      );
    return row ? { ...row.upload, albumTitle: row.albumTitle } : null;
  }

  /**
   * Makes a moved upload an item of its album (`pending`, so unlisted until it's processed) and
   * returns its job and backup to queue. A retry returns the job again while it's still queued,
   * and the backup until it's done.
   *
   * If the album already has the file (by checksum and size), the upload is a duplicate of that
   * item instead, with nothing to queue. The items' unique constraint decides, so two copies
   * promoted at once can't both get in.
   */
  public addItem(uploadId: string, item: NewItem): Promise<AddedItem> {
    const { uploads, items, columns } = this.t;
    return this.db.transaction(async (tx): Promise<AddedItem> => {
      const [upload] = await tx
        .select(columns.uploads)
        .from(uploads)
        .where(eq(uploads.id, uploadId))
        .for('update');
      if (!upload) return { outcome: 'skipped' };
      const { uploaderId } = upload;

      const promoted = await this.promoted(tx, upload);
      if (promoted) return promoted;
      if (upload.status !== 'uploaded') return { outcome: 'skipped' };

      const { media, motion } = item;
      const [created] = await tx
        .insert(items)
        .values({
          albumId: upload.albumId,
          fileName: upload.fileName,
          kind: upload.kind,
          status: 'pending',
          originalBucket: item.original.bucket,
          originalKey: item.original.key,
          originalEtag: item.original.etag,
          originalSizeBytes: item.original.sizeBytes,
          checksumCrc64nvme: item.checksumCrc64nvme,
          motionBucket: motion?.bucket ?? null,
          motionKey: motion?.key ?? null,
          motionEtag: motion?.etag ?? null,
          motionSizeBytes: motion?.sizeBytes ?? null,
          mediaWidth: media.width,
          mediaHeight: media.height,
          durationMs: media.durationMs,
          orientation: media.orientation,
          rotationDeg: media.rotationDeg,
          hdr: media.hdr,
          motionHdr: media.motionHdr,
          takenAt: item.takenAt,
          takenAtSource: item.takenAtSource,
          uploadedBy: uploaderId,
        })
        .onConflictDoNothing({
          target: [
            items.albumId,
            items.checksumCrc64nvme,
            items.originalSizeBytes,
          ],
        })
        .returning(columns.items);

      if (!created) {
        const [original] = await tx
          .select({ id: items.id })
          .from(items)
          .where(
            and(
              eq(items.albumId, upload.albumId),
              eq(items.checksumCrc64nvme, item.checksumCrc64nvme),
              eq(items.originalSizeBytes, item.original.sizeBytes),
            ),
          );
        await tx
          .update(uploads)
          .set({
            status: 'duplicate',
            duplicateOfItemId: original?.id ?? null,
            updatedAt: new Date(),
          })
          .where(eq(uploads.id, uploadId));
        return {
          outcome: 'duplicate',
          uploaderId,
          duplicateOf: original?.id ?? null,
        };
      }

      const job = await newJob(
        this.t,
        tx,
        created,
        derivativesFor(created.kind, created.motionKey !== null),
      );
      const backup = await queueBackup(this.t, tx, created);
      await tx
        .update(uploads)
        .set({ status: 'done', itemId: created.id, updatedAt: new Date() })
        .where(eq(uploads.id, uploadId));
      return {
        outcome: 'item',
        albumId: upload.albumId,
        uploaderId,
        toQueue: [job],
        toBackup: [backup],
      };
    });
  }

  /** Fails an `uploaded` upload that couldn't be made an item; its uploader, if it was one. */
  /**
   * What's left to do for an upload `addItem` already took (a retry): an item's job while it's
   * still queued and its backup until it's done, or a duplicate's copies to delete. Null if it
   * hasn't been taken.
   */
  public resume(uploadId: string): Promise<AddedItem | null> {
    const { uploads, columns } = this.t;
    return this.db.transaction(async (tx) => {
      const [upload] = await tx
        .select(columns.uploads)
        .from(uploads)
        .where(eq(uploads.id, uploadId))
        .for('update');
      return upload ? await this.promoted(tx, upload) : null;
    });
  }

  private async promoted(tx: Tx, upload: UploadRow): Promise<AddedItem | null> {
    const { uploaderId } = upload;
    if (upload.status === 'done' && upload.itemId) {
      const { items, itemJobs, itemBackups, columns } = this.t;
      // A retry: whatever's still to queue.
      const [existing] = await tx
        .select({
          item: columns.items,
          job: columns.itemJobs,
          backup: columns.itemBackups,
        })
        .from(items)
        .leftJoin(itemJobs, eq(itemJobs.itemId, items.id))
        .leftJoin(itemBackups, eq(itemBackups.itemId, items.id))
        .where(eq(items.id, upload.itemId));
      if (!existing) return { outcome: 'skipped' };
      const { job, backup } = existing;
      return {
        outcome: 'item',
        albumId: upload.albumId,
        uploaderId,
        toQueue:
          job?.state === 'queued'
            ? [toJobInput(existing.item, job.token, job.derivatives)]
            : [],
        toBackup:
          backup?.status === 'done' ? [] : [toBackupInput(existing.item)],
      };
    }
    if (upload.status === 'duplicate') {
      return {
        outcome: 'duplicate',
        uploaderId,
        duplicateOf: upload.duplicateOfItemId,
      };
    }
    return null;
  }

  /**
   * Fails an upload still waiting to be promoted (one that's an item or a duplicate already stays
   * one). Returns it, so its copies can go: no item has them. Null if it wasn't waiting.
   */
  public async failUpload(
    uploadId: string,
    error: string,
  ): Promise<UploadRow | null> {
    const { uploads, columns } = this.t;
    const [failed] = await this.db
      .update(uploads)
      .set({
        status: 'failed',
        error: error.slice(0, 1000),
        updatedAt: new Date(),
      })
      .where(and(eq(uploads.id, uploadId), eq(uploads.status, 'uploaded')))
      .returning(columns.uploads);
    return failed ?? null;
  }

  /** Uploads that have waited since before `before` to be promoted, oldest first. */
  public async waitingSince(before: Date, limit: number): Promise<string[]> {
    const { uploads } = this.t;
    const rows = await this.db
      .select({ id: uploads.id })
      .from(uploads)
      .where(and(eq(uploads.status, 'uploaded'), lt(uploads.updatedAt, before)))
      .orderBy(asc(uploads.createdAt))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /** Gives up on uploads still going since before `before`; their uploaders, by upload. */
  public async expire(
    before: Date,
  ): Promise<{ uploadId: string; uploaderId: string }[]> {
    const { uploads } = this.t;
    return await this.db
      .update(uploads)
      .set({ status: 'aborted', error: 'expired', updatedAt: new Date() })
      .where(
        and(eq(uploads.status, 'uploading'), lt(uploads.createdAt, before)),
      )
      .returning({
        uploadId: uploads.id,
        uploaderId: uploads.uploaderId,
      });
  }
}
