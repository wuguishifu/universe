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
  type S3Location,
} from '../common/album-types';
import { PHOTOS_LIBRARY_OPTIONS, type PhotosLibraryOptions } from '../config';
import { LibraryTables } from '../tables';

import { lockAlbums } from './album-items';
import { queueBackup, toBackupInput } from './backups.store';
import { isUuid, type ItemRow, type Tx, type UploadRow } from './db';
import { newJob, toJobInput } from './processing.store';

/** An upload and its item, if it has one, for `statuses`. */
export type UploadWithItem = {
  upload: UploadRow;
  item: Pick<ItemRow, 'id' | 'status'> | null;
  jobError: string | null;
};

/** What making a moved upload an item, and adding it to its album, did. */
export type AddedItem =
  | {
      outcome: 'item';
      /** Null if it's only for the uploader's library. */
      albumId: string | null;
      uploaderId: string;
      /**
       * The item's original. It isn't the upload's copy if the uploader had the file already: that
       * item was added to the album, and nothing has the copy.
       */
      original: S3Location;
      toQueue: JobInput[];
      toBackup: BackupInput[];
    }
  | {
      outcome: 'duplicate';
      /** Null if it was only for the uploader's library. */
      albumId: string | null;
      uploaderId: string;
      duplicateOf: string | null;
    }
  /** The upload is gone, or isn't waiting to be promoted. */
  | { outcome: 'skipped' };

type StoredObject = {
  bucket: string;
  key: string;
  etag: string;
  sizeBytes: number;
};

/** Which file it is: two with the same checksum and size are the same one. */
type FileIdentity = { checksumCrc64nvme: string; sizeBytes: number };

/** The uploads that `start` saves, before anything's sent. */
type NewUpload = Omit<
  PhotosLibrarySchema['uploads']['$inferInsert'],
  'id' | 'status' | 'itemId' | 'duplicateOfItemId'
>;

/** Runs in the transaction that saves a new upload, for what the app keeps about it. */
export type UploadSaved = (tx: Tx, uploadId: string) => Promise<void>;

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
    @Inject(PHOTOS_LIBRARY_OPTIONS)
    private readonly options: PhotosLibraryOptions,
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

  /** Saves a new upload, `uploading`. */
  public async create(values: NewUpload, saved?: UploadSaved): Promise<string> {
    const { uploads } = this.t;
    return await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(uploads)
        .values(values)
        .returning({ id: uploads.id });
      if (!created) throw new Error("The upload wasn't saved");
      await saved?.(tx, created.id);
      return created.id;
    });
  }

  /**
   * Saves an upload that needn't be sent, since its file is here: `duplicate` of the album's item
   * that has it, or `done` with the uploader's own item, which this adds to the album. Without an
   * album it's a `duplicate` of their own item. Null, with nothing saved, for a file that's new.
   * `changed` is whether the album looks different: it has the item now, or the app put it somewhere
   * in it (`uploadPlaced`).
   */
  public createKnown(
    values: NewUpload,
    file: FileIdentity,
    saved?: UploadSaved,
  ): Promise<{ uploadId: string; itemId: string; changed: boolean } | null> {
    const { uploads } = this.t;
    return this.db.transaction(async (tx) => {
      const known = await this.addKnown(tx, values, file);
      if (!known) return null;
      const { itemId, added } = known;
      const [created] = await tx
        .insert(uploads)
        .values({
          ...values,
          ...(added
            ? { status: 'done', itemId }
            : { status: 'duplicate', duplicateOfItemId: itemId }),
        })
        .returning({ id: uploads.id });
      if (!created) throw new Error("The upload wasn't saved");
      await saved?.(tx, created.id);
      const placed = await this.place(
        tx,
        { ...values, id: created.id },
        itemId,
      );
      return { uploadId: created.id, itemId, changed: added || placed };
    });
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
   * album's title, if it's for one. Null for anything else.
   */
  public async toPromote(
    uploadId: string,
  ): Promise<(UploadRow & { albumTitle: string | null }) | null> {
    if (!isUuid(uploadId)) return null;
    const { uploads, albums, columns } = this.t;
    const [row] = await this.db
      .select({ upload: columns.uploads, albumTitle: albums.title })
      .from(uploads)
      .leftJoin(albums, eq(albums.id, uploads.albumId))
      .where(
        and(
          eq(uploads.id, uploadId),
          inArray(uploads.status, ['uploaded', 'done', 'duplicate']),
        ),
      );
    return row ? { ...row.upload, albumTitle: row.albumTitle } : null;
  }

  /**
   * Makes a moved upload its uploader's item (`pending`, so unlisted until it's processed), adds it to
   * the upload's album if it has one, and returns its job and backup to queue. A retry returns the job again while
   * it's still queued, and the backup until it's done.
   *
   * If the album already has the file (by checksum and size), the upload is a duplicate of that item
   * instead, with nothing to queue. If it doesn't but the uploader does, their item is added to it.
   * Without an album, it's a duplicate if the uploader has the file.
   */
  public addItem(uploadId: string, item: NewItem): Promise<AddedItem> {
    const { uploads, items, albumItems, columns } = this.t;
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

      const known = await this.addKnown(tx, upload, {
        checksumCrc64nvme: item.checksumCrc64nvme,
        sizeBytes: item.original.sizeBytes,
      });
      if (known) {
        const [taken] = await tx
          .update(uploads)
          .set({
            ...(known.added
              ? { status: 'done', itemId: known.itemId }
              : { status: 'duplicate', duplicateOfItemId: known.itemId }),
            updatedAt: new Date(),
          })
          .where(eq(uploads.id, uploadId))
          .returning(columns.uploads);
        await this.place(tx, upload, known.itemId);
        const added = taken && (await this.promoted(tx, taken));
        return added ?? { outcome: 'skipped' };
      }

      const { media, motion } = item;
      const [created] = await tx
        .insert(items)
        .values({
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
        .returning(columns.items);
      if (!created) throw new Error("The item wasn't saved");
      if (upload.albumId !== null) {
        await tx
          .insert(albumItems)
          .values({ albumId: upload.albumId, itemId: created.id });
        await this.place(tx, upload, created.id);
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
        original: item.original,
        toQueue: [job],
        toBackup: [backup],
      };
    });
  }

  /** Has the app put an upload's item where it goes in the album, once the album has it. */
  private async place(
    tx: Tx,
    { id: uploadId, albumId }: { id: string; albumId?: string | null },
    itemId: string,
  ): Promise<boolean> {
    if (!albumId || !this.options.uploadPlaced) return false;
    return await this.options.uploadPlaced(tx, { uploadId, albumId, itemId });
  }

  /**
   * Finds a file that's here already, for an upload into an album: `added` if it's the uploader's own
   * item, which this adds to the album, or not if the album has it, whoever uploaded that one. For
   * one without an album, it's only the uploader's own, and there's nothing to add it to. Null for a
   * new file. Until the transaction ends, no other upload of the file gets past this, so two
   * at once can't both make it an item.
   */
  private async addKnown(
    tx: Tx,
    { albumId, uploaderId }: { albumId?: string | null; uploaderId: string },
    { checksumCrc64nvme, sizeBytes }: FileIdentity,
  ): Promise<{ itemId: string; added: boolean } | null> {
    const { items, albumItems } = this.t;
    const lock = JSON.stringify([
      this.t.schemaName,
      checksumCrc64nvme,
      sizeBytes,
    ]);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`,
    );
    const isFile = and(
      eq(items.checksumCrc64nvme, checksumCrc64nvme),
      eq(items.originalSizeBytes, sizeBytes),
    );
    // Locked, so it isn't deleted before it's added. Before the album, as everything does.
    const [own] = await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.uploadedBy, uploaderId), isFile))
      .orderBy(asc(items.id))
      .limit(1)
      .for('key share');
    if (!albumId) return own ? { itemId: own.id, added: false } : null;
    await lockAlbums(this.t, tx, [albumId]);
    const [inAlbum] = await tx
      .select({ id: items.id })
      .from(items)
      .innerJoin(albumItems, eq(albumItems.itemId, items.id))
      .where(and(eq(albumItems.albumId, albumId), isFile))
      .limit(1);
    if (inAlbum) return { itemId: inAlbum.id, added: false };
    if (!own) return null;
    await tx.insert(albumItems).values({ albumId, itemId: own.id });
    return { itemId: own.id, added: true };
  }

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
        original: {
          bucket: existing.item.originalBucket,
          key: existing.item.originalKey,
        },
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
        albumId: upload.albumId,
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
