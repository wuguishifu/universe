import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, lt, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  albumAlbums,
  albumItemBackups,
  albumItemJobs,
  albumItems,
  albumUploads,
  type ALBUM_TAKEN_AT_SOURCES,
} from '@projects/janktm-db-schema';

import {
  type BackupInput,
  derivativesFor,
  type JobInput,
  type MediaInfo,
} from '../modules/common/album-types';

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

export type NewItem = {
  original: { bucket: string; key: string; etag: string; sizeBytes: number };
  checksumCrc64nvme: string;
  media: MediaInfo;
  takenAt: Date;
  takenAtSource: (typeof ALBUM_TAKEN_AT_SOURCES)[number];
};

@Injectable()
export class UploadsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  public async countUploading(uploaderId: string): Promise<number> {
    const [counted] = await this.db
      .select({ n: count() })
      .from(albumUploads)
      .where(
        and(
          eq(albumUploads.uploaderId, uploaderId),
          eq(albumUploads.status, 'uploading'),
        ),
      );
    return counted?.n ?? 0;
  }

  public async create(
    values: Omit<typeof albumUploads.$inferInsert, 'id' | 'status'>,
  ): Promise<string> {
    const [created] = await this.db
      .insert(albumUploads)
      .values(values)
      .returning({ id: albumUploads.id });
    if (!created) throw new Error("The upload wasn't saved");
    return created.id;
  }

  /** The upload, if it's `uploaderId`'s. */
  public async getOwn(
    uploadId: string,
    uploaderId: string,
  ): Promise<UploadRow | null> {
    if (!isUuid(uploadId)) return null;
    const [upload] = await this.db
      .select()
      .from(albumUploads)
      .where(
        and(
          eq(albumUploads.id, uploadId),
          eq(albumUploads.uploaderId, uploaderId),
        ),
      );
    return upload ?? null;
  }

  /** Saves S3's ID for a multipart upload, once. Returns the one it has. */
  public async setS3UploadId(
    uploadId: string,
    s3UploadId: string,
  ): Promise<string | null> {
    await this.db
      .update(albumUploads)
      .set({ s3UploadId, updatedAt: new Date() })
      .where(
        and(
          eq(albumUploads.id, uploadId),
          sql`${albumUploads.s3UploadId} is null`,
        ),
      );
    const [upload] = await this.db
      .select({ s3UploadId: albumUploads.s3UploadId })
      .from(albumUploads)
      .where(eq(albumUploads.id, uploadId));
    return upload?.s3UploadId ?? null;
  }

  /** Moves an upload from one status to another; whether it was in `from`. */
  public async move(
    uploadId: string,
    from: UploadRow['status'],
    to: UploadRow['status'],
    error?: string,
  ): Promise<boolean> {
    const moved = await this.db
      .update(albumUploads)
      .set({
        status: to,
        updatedAt: new Date(),
        ...(error === undefined ? {} : { error: error.slice(0, 1000) }),
      })
      .where(and(eq(albumUploads.id, uploadId), eq(albumUploads.status, from)))
      .returning({ id: albumUploads.id });
    return moved.length > 0;
  }

  /** `uploaderId`'s uploads of these, with their items. */
  public async withItems(
    uploaderId: string,
    uploadIds: string[],
  ): Promise<UploadWithItem[]> {
    const ids = uploadIds.filter(isUuid);
    if (ids.length === 0) return [];
    return await this.db
      .select({
        upload: albumUploads,
        item: { id: albumItems.id, status: albumItems.status },
        jobError: albumItemJobs.error,
      })
      .from(albumUploads)
      .leftJoin(albumItems, eq(albumItems.id, albumUploads.itemId))
      .leftJoin(albumItemJobs, eq(albumItemJobs.itemId, albumItems.id))
      .where(
        and(
          eq(albumUploads.uploaderId, uploaderId),
          inArray(albumUploads.id, ids),
        ),
      );
  }

  /**
   * An upload waiting to be promoted, or promoted already (a retry finishes what's left), with its
   * album's title. Null for anything else.
   */
  public async toPromote(
    uploadId: string,
  ): Promise<(UploadRow & { albumTitle: string }) | null> {
    if (!isUuid(uploadId)) return null;
    const [row] = await this.db
      .select({ upload: albumUploads, albumTitle: albumAlbums.title })
      .from(albumUploads)
      .innerJoin(albumAlbums, eq(albumAlbums.id, albumUploads.albumId))
      .where(
        and(
          eq(albumUploads.id, uploadId),
          inArray(albumUploads.status, ['uploaded', 'done', 'duplicate']),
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
    return this.db.transaction(async (tx): Promise<AddedItem> => {
      const [upload] = await tx
        .select()
        .from(albumUploads)
        .where(eq(albumUploads.id, uploadId))
        .for('update');
      if (!upload) return { outcome: 'skipped' };
      const { uploaderId } = upload;

      const promoted = await this.promoted(tx, upload);
      if (promoted) return promoted;
      if (upload.status !== 'uploaded') return { outcome: 'skipped' };

      const { media } = item;
      const [created] = await tx
        .insert(albumItems)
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
            albumItems.albumId,
            albumItems.checksumCrc64nvme,
            albumItems.originalSizeBytes,
          ],
        })
        .returning();

      if (!created) {
        const [original] = await tx
          .select({ id: albumItems.id })
          .from(albumItems)
          .where(
            and(
              eq(albumItems.albumId, upload.albumId),
              eq(albumItems.checksumCrc64nvme, item.checksumCrc64nvme),
              eq(albumItems.originalSizeBytes, item.original.sizeBytes),
            ),
          );
        await tx
          .update(albumUploads)
          .set({
            status: 'duplicate',
            duplicateOfItemId: original?.id ?? null,
            updatedAt: new Date(),
          })
          .where(eq(albumUploads.id, uploadId));
        return {
          outcome: 'duplicate',
          uploaderId,
          duplicateOf: original?.id ?? null,
        };
      }

      const job = await newJob(
        tx,
        created,
        derivativesFor(created.kind, false),
      );
      const backup = await queueBackup(tx, created);
      await tx
        .update(albumUploads)
        .set({ status: 'done', itemId: created.id, updatedAt: new Date() })
        .where(eq(albumUploads.id, uploadId));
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
    return this.db.transaction(async (tx) => {
      const [upload] = await tx
        .select()
        .from(albumUploads)
        .where(eq(albumUploads.id, uploadId))
        .for('update');
      return upload ? await this.promoted(tx, upload) : null;
    });
  }

  private async promoted(tx: Tx, upload: UploadRow): Promise<AddedItem | null> {
    const { uploaderId } = upload;
    if (upload.status === 'done' && upload.itemId) {
      // A retry: whatever's still to queue.
      const [existing] = await tx
        .select({
          item: albumItems,
          job: albumItemJobs,
          backup: albumItemBackups,
        })
        .from(albumItems)
        .leftJoin(albumItemJobs, eq(albumItemJobs.itemId, albumItems.id))
        .leftJoin(albumItemBackups, eq(albumItemBackups.itemId, albumItems.id))
        .where(eq(albumItems.id, upload.itemId));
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
    const [failed] = await this.db
      .update(albumUploads)
      .set({
        status: 'failed',
        error: error.slice(0, 1000),
        updatedAt: new Date(),
      })
      .where(
        and(eq(albumUploads.id, uploadId), eq(albumUploads.status, 'uploaded')),
      )
      .returning();
    return failed ?? null;
  }

  /** Uploads that have waited since before `before` to be promoted, oldest first. */
  public async waitingSince(before: Date, limit: number): Promise<string[]> {
    const rows = await this.db
      .select({ id: albumUploads.id })
      .from(albumUploads)
      .where(
        and(
          eq(albumUploads.status, 'uploaded'),
          lt(albumUploads.updatedAt, before),
        ),
      )
      .orderBy(asc(albumUploads.createdAt))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /** Gives up on uploads still going since before `before`; their uploaders, by upload. */
  public async expire(
    before: Date,
  ): Promise<{ uploadId: string; uploaderId: string }[]> {
    return await this.db
      .update(albumUploads)
      .set({ status: 'aborted', error: 'expired', updatedAt: new Date() })
      .where(
        and(
          eq(albumUploads.status, 'uploading'),
          lt(albumUploads.createdAt, before),
        ),
      )
      .returning({
        uploadId: albumUploads.id,
        uploaderId: albumUploads.uploaderId,
      });
  }
}
