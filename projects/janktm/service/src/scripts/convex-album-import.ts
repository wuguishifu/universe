// Only imports types and node:crypto, so its spec can run this file on Node's type stripping.
import { randomBytes } from 'node:crypto';

import type {
  albumAlbums,
  albumDerivatives,
  albumItemBackups,
  albumItemJobs,
  albumItems,
  albumPendingDeletes,
} from '@projects/janktm-db-schema';

/**
 * What import-convex.ts writes, worked out from a Convex export's album tables. Kept apart from the
 * script so it can be tested without a database.
 */

// The export's documents: the fields of the Convex album tables (albumAlbums, albumItems,
// albumUploads, albumTasks) as an export has them, with every number a float.
export type ConvexS3Object = {
  bucket: string;
  key: string;
  etag: string;
  sizeBytes: number;
};
type Location = { bucket: string; key: string };
type ConvexDerivative = Location & {
  contentType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
};
export type ConvexAlbum = {
  _id: string;
  _creationTime: number;
  slug: string;
  title: string;
  coverItemId?: string;
  createdAt?: number;
};
export type ConvexItem = {
  _id: string;
  _creationTime: number;
  albumId: string;
  fileName: string;
  kind: 'photo' | 'video';
  original: ConvexS3Object;
  checksumCrc64nvme?: string;
  duplicateOf?: string;
  motion?: ConvexS3Object;
  media: {
    width?: number;
    height?: number;
    durationMs?: number;
    orientation?: number;
    rotationDeg?: number;
    hdr?: boolean;
    motionHdr?: boolean;
  };
  takenAt: number;
  takenAtSource: Row<typeof albumItems>['takenAtSource'];
  width?: number;
  height?: number;
  status: 'pending' | 'ready' | 'failed' | 'duplicate';
  derivatives: Partial<
    Record<Row<typeof albumDerivatives>['kind'], ConvexDerivative>
  >;
  job?: {
    token: string;
    state: 'queued' | 'failed';
    derivatives: Row<typeof albumDerivatives>['kind'][];
    queuedAt: number;
    error?: string;
  };
  garbage?: Location[];
  backup?:
    | { status: 'queued'; queuedAt: number }
    | {
        status: 'done';
        bucket: string;
        key: string;
        versionId: string | null;
        checksumCrc64nvme: string;
        sizeBytes: number;
        storageClass: string;
        backedUpAt: number;
      }
    | { status: 'failed'; error: string; failedAt: number };
};
export type ConvexUpload = {
  _id: string;
  _creationTime: number;
  albumId: string;
  uploaderId: string;
  fileName: string;
  status: 'uploading' | 'uploaded' | 'done' | 'failed' | 'aborted';
  itemId?: string;
};
export type ConvexTask = {
  _id: string;
  task:
    { kind: 'queue'; itemId: string } | { kind: 'delete'; objects: Location[] };
  failedAt?: number;
  error?: string;
};

export type ConvexAlbumExport = {
  albums: ConvexAlbum[];
  items: ConvexItem[];
  uploads: ConvexUpload[];
  tasks: ConvexTask[];
};

type Row<T extends { $inferInsert: unknown }> = T['$inferInsert'];

/** The schema's ALBUM_DERIVATIVE_KINDS, which this file can't import at runtime. */
const DERIVATIVE_KINDS = [
  'thumb',
  'display',
  'hover',
  'preview',
] as const satisfies readonly Row<typeof albumDerivatives>['kind'][];

/** An item that isn't imported, with every object of its to clean up by hand. */
export type LeftOutItem = {
  convexId: string;
  album: string;
  fileName: string;
  /** For a collision, the item kept in its place (its Convex ID). */
  keptInstead?: string;
  objects: string[];
};

export type ImportPlan = {
  albums: (Row<typeof albumAlbums> & { id: string })[];
  items: (Row<typeof albumItems> & { id: string })[];
  derivatives: Row<typeof albumDerivatives>[];
  itemJobs: Row<typeof albumItemJobs>[];
  itemBackups: Row<typeof albumItemBackups>[];
  pendingDeletes: Row<typeof albumPendingDeletes>[];
  /** Each album's `updated_at`, set once its items are in (the triggers set it to now). */
  albumUpdatedAt: Map<string, Date>;
  /** Convex item IDs and the IDs they get. */
  itemIds: Map<string, string>;
  report: {
    /** Items Convex had as duplicates: not imported. */
    duplicates: LeftOutItem[];
    /**
     * Items with the same checksum and size as another item of their album, which Postgres won't
     * take: the first ready one (else the first) is kept.
     */
    collisions: LeftOutItem[];
    /** Imported, but to (re)process: never processed, failed, or a reprocess that never finished. */
    unprocessed: { id: string; album: string; fileName: string; why: string }[];
    /** Uploads still going: the browser's lost them, and the files expire from incoming. */
    abandonedUploads: number;
    /** Tasks Convex gave up on, for a look. */
    failedTasks: {
      convexId: string;
      task: ConvexTask['task'];
      error?: string;
    }[];
  };
};

/** Why the export can't be imported, so nothing is. */
export class ImportBlockedError extends Error {
  override readonly name = 'ImportBlockedError';
}

/**
 * The rows to insert for an export, and what doesn't make it.
 *
 * @throws ImportBlockedError while janktm-service still has work in Convex (uploads waiting to be
 *   promoted, tasks to do), or for an item without a checksum, which every item should have.
 */
export function planImport(data: ConvexAlbumExport): ImportPlan {
  const waiting = data.uploads.filter((upload) => upload.status === 'uploaded');
  const pendingTasks = data.tasks.filter((task) => task.failedAt === undefined);
  const unchecksummed = data.items.filter(
    (item) => item.status !== 'duplicate' && !item.checksumCrc64nvme,
  );
  const blockers = [
    waiting.length > 0 &&
      `${waiting.length} uploads are waiting to be promoted: let janktm-service finish them`,
    pendingTasks.length > 0 &&
      `${pendingTasks.length} album tasks are still to do: let janktm-service finish them`,
    unchecksummed.length > 0 &&
      `${unchecksummed.length} items have no checksum (e.g. ${unchecksummed[0]?._id}): pass --compute-checksums to read them from S3`,
  ].filter((blocker): blocker is string => typeof blocker === 'string');
  if (blockers.length > 0) throw new ImportBlockedError(blockers.join('\n'));

  const albumIds = idsFor(data.albums);
  const albumById = new Map(data.albums.map((album) => [album._id, album]));
  const albumName = (convexId: string) =>
    albumById.get(convexId)?.slug ?? convexId;

  // Collisions: items Postgres would take as one file twice.
  const duplicates: LeftOutItem[] = [];
  const groups = new Map<string, ConvexItem[]>();
  for (const item of data.items) {
    if (item.status === 'duplicate') {
      duplicates.push(leftOut(item, albumName(item.albumId)));
      continue;
    }
    const key = `${item.albumId}/${item.checksumCrc64nvme}/${item.original.sizeBytes}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const kept: ConvexItem[] = [];
  const collisions: LeftOutItem[] = [];
  /** A left-out item's Convex ID to the one kept in its place. */
  const replacedBy = new Map<string, string>();
  for (const group of groups.values()) {
    const [keeper, ...rest] = [...group].sort(
      (a, b) =>
        Number(b.status === 'ready') - Number(a.status === 'ready') ||
        a._creationTime - b._creationTime,
    );
    if (!keeper) continue;
    kept.push(keeper);
    for (const item of rest.sort((a, b) => a._creationTime - b._creationTime)) {
      replacedBy.set(item._id, keeper._id);
      collisions.push({
        ...leftOut(item, albumName(item.albumId)),
        keptInstead: keeper._id,
      });
    }
  }

  const itemIds = idsFor(kept);
  const itemId = (convexId: string) => {
    const id = itemIds.get(replacedBy.get(convexId) ?? convexId);
    if (!id) throw new Error(`Nothing in the export has item ID ${convexId}`);
    return id;
  };
  const albumId = (convexId: string) => {
    const id = albumIds.get(convexId);
    if (!id) throw new Error(`Nothing in the export has album ID ${convexId}`);
    return id;
  };

  const uploaderOf = new Map(
    data.uploads.flatMap((upload) =>
      upload.status === 'done' && upload.itemId
        ? [[upload.itemId, upload.uploaderId] as const]
        : [],
    ),
  );

  const albums = data.albums.map((album) => ({
    id: albumId(album._id),
    legacyId: album._id,
    slug: album.slug,
    title: album.title,
    coverItemId: album.coverItemId
      ? itemIdOrNull(album.coverItemId, itemIds, replacedBy)
      : null,
    happenedAt: at(album.createdAt),
    createdAt: new Date(album._creationTime),
  }));

  const items: ImportPlan['items'] = [];
  const derivatives: ImportPlan['derivatives'] = [];
  const itemJobs: ImportPlan['itemJobs'] = [];
  const itemBackups: ImportPlan['itemBackups'] = [];
  const pendingDeletes: ImportPlan['pendingDeletes'] = [];
  const unprocessed: ImportPlan['report']['unprocessed'] = [];
  const lastListed = new Map<string, number>();
  for (const item of kept) {
    const id = itemId(item._id);
    const { media, motion } = item;
    items.push({
      id,
      legacyId: item._id,
      albumId: albumId(item.albumId),
      fileName: item.fileName,
      kind: item.kind,
      status: item.status === 'duplicate' ? 'pending' : item.status,
      originalBucket: item.original.bucket,
      originalKey: item.original.key,
      originalEtag: item.original.etag,
      originalSizeBytes: Math.round(item.original.sizeBytes),
      checksumCrc64nvme: item.checksumCrc64nvme ?? '',
      motionBucket: motion?.bucket ?? null,
      motionKey: motion?.key ?? null,
      motionEtag: motion?.etag ?? null,
      motionSizeBytes: int(motion?.sizeBytes),
      mediaWidth: int(media.width),
      mediaHeight: int(media.height),
      durationMs: int(media.durationMs),
      orientation: int(media.orientation),
      rotationDeg: int(media.rotationDeg),
      hdr: media.hdr ?? null,
      motionHdr: media.motionHdr ?? null,
      takenAt: new Date(item.takenAt),
      takenAtSource: item.takenAtSource,
      width: int(item.width),
      height: int(item.height),
      uploadedBy: uploaderOf.get(item._id) ?? null,
      createdAt: new Date(item._creationTime),
    });
    for (const kind of DERIVATIVE_KINDS) {
      const derivative = item.derivatives[kind];
      if (!derivative) continue;
      derivatives.push({
        itemId: id,
        kind,
        bucket: derivative.bucket,
        key: derivative.key,
        contentType: derivative.contentType,
        sizeBytes: Math.round(derivative.sizeBytes),
        width: int(derivative.width),
        height: int(derivative.height),
        durationMs: int(derivative.durationMs),
      });
    }
    if (item.job) {
      itemJobs.push({
        itemId: id,
        token: item.job.token,
        state: item.job.state,
        derivatives: item.job.derivatives,
        error: item.job.error ?? null,
        queuedAt: new Date(item.job.queuedAt),
      });
    }
    if (item.backup) itemBackups.push(backupRow(id, item.backup));
    for (const object of item.garbage ?? []) {
      pendingDeletes.push({ bucket: object.bucket, key: object.key });
    }

    const album = albumName(item.albumId);
    if (item.status === 'ready') {
      lastListed.set(
        item.albumId,
        Math.max(lastListed.get(item.albumId) ?? 0, item._creationTime),
      );
      if (item.job?.state === 'queued') {
        unprocessed.push({
          id,
          album,
          fileName: item.fileName,
          why: 'listed, but its reprocess never finished',
        });
      }
    } else {
      unprocessed.push({
        id,
        album,
        fileName: item.fileName,
        why:
          item.status === 'failed'
            ? `processing failed: ${item.job?.error ?? 'no error recorded'}`
            : 'never processed',
      });
    }
  }

  const albumUpdatedAt = new Map(
    data.albums.map((album) => [
      albumId(album._id),
      new Date(Math.max(album._creationTime, lastListed.get(album._id) ?? 0)),
    ]),
  );

  return {
    albums,
    items,
    derivatives,
    itemJobs,
    itemBackups,
    pendingDeletes: dedupe(pendingDeletes),
    albumUpdatedAt,
    itemIds,
    report: {
      duplicates,
      collisions,
      unprocessed,
      abandonedUploads: data.uploads.filter(
        (upload) => upload.status === 'uploading',
      ).length,
      failedTasks: data.tasks
        .filter((task) => task.failedAt !== undefined)
        .map((task) => ({
          convexId: task._id,
          task: task.task,
          error: task.error,
        })),
    },
  };
}

function itemIdOrNull(
  convexId: string,
  itemIds: Map<string, string>,
  replacedBy: Map<string, string>,
): string | null {
  return itemIds.get(replacedBy.get(convexId) ?? convexId) ?? null;
}

function backupRow(
  itemId: string,
  backup: NonNullable<ConvexItem['backup']>,
): Row<typeof albumItemBackups> {
  switch (backup.status) {
    case 'queued':
      return { itemId, status: 'queued', queuedAt: new Date(backup.queuedAt) };
    case 'done':
      return {
        itemId,
        status: 'done',
        bucket: backup.bucket,
        key: backup.key,
        versionId: backup.versionId,
        checksumCrc64nvme: backup.checksumCrc64nvme,
        sizeBytes: Math.round(backup.sizeBytes),
        storageClass: backup.storageClass,
        backedUpAt: new Date(backup.backedUpAt),
      };
    case 'failed':
      return {
        itemId,
        status: 'failed',
        error: backup.error,
        failedAt: new Date(backup.failedAt),
      };
  }
}

/** Every object an item has, as `bucket/key`: its original, motion, derivatives and garbage. */
function leftOut(item: ConvexItem, album: string): LeftOutItem {
  const objects = [
    item.original,
    item.motion,
    ...Object.values(item.derivatives),
    ...(item.garbage ?? []),
  ].flatMap((object) => (object ? [`${object.bucket}/${object.key}`] : []));
  if (item.backup?.status === 'done') {
    objects.push(`${item.backup.bucket}/${item.backup.key} (backup)`);
  }
  return { convexId: item._id, album, fileName: item.fileName, objects };
}

function dedupe<T extends { bucket: string; key: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.bucket}/${row.key}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function at(ms: number | undefined): Date | null {
  return ms === undefined ? null : new Date(ms);
}

function int(n: number | undefined): number | null {
  return n === undefined ? null : Math.round(n);
}

/**
 * A UUIDv7 for each document, from its `_creationTime`, in the same order: documents made in the
 * same millisecond get a counter in the 12 bits after the version (RFC 9562's method 1), so ties
 * that Convex broke by `_creationTime`'s fraction sort the same way by ID.
 */
export function idsFor(
  docs: { _id: string; _creationTime: number }[],
): Map<string, string> {
  const ids = new Map<string, string>();
  let lastMs = -1;
  let counter = 0;
  for (const doc of [...docs].sort(
    (a, b) => a._creationTime - b._creationTime,
  )) {
    const ms = Math.floor(doc._creationTime);
    counter = ms === lastMs ? counter + 1 : 0;
    if (counter > 0xfff) {
      throw new Error(`More than 4096 documents were made at ${ms}`);
    }
    lastMs = ms;
    ids.set(doc._id, uuidv7(ms, counter));
  }
  return ids;
}

function uuidv7(ms: number, counter: number): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(ms, 0, 6);
  bytes[6] = 0x70 | (counter >> 8);
  bytes[7] = counter & 0xff;
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
