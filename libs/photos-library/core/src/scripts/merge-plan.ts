// Only type imports, so the spec can run this file on Node's type stripping.
import type {
  PhotosLibraryItemStatus,
  PhotosLibraryTakenAtSource,
} from '@libs/photos-library-db-schema';

/** One of an uploader's items that are the same file. */
export type Copy = {
  id: string;
  status: PhotosLibraryItemStatus;
  /** How big a Live Photo's video is; null without one. */
  motionSizeBytes: number | null;
  takenAtSource: PhotosLibraryTakenAtSource;
};

export type MergePlan<T extends Copy> =
  | {
      keeper: T;
      /** The others, which go. */
      copies: T[];
      /** The one whose capture time the keeper takes, if its source is better than the keeper's. */
      takenAtFrom: T | null;
    }
  /** Why they're left alone. */
  | { leave: string };

/** Best first, as `PHOTOS_LIBRARY_TAKEN_AT_SOURCES` has them. */
const SOURCE_RANK: Record<PhotosLibraryTakenAtSource, number> = {
  metadata: 0,
  metadataLocal: 1,
  mvhd: 2,
  filename: 3,
  folder: 4,
  lastModified: 5,
};

/**
 * Which of one file's items to keep: one that's listed, with its Live Photo video, whose capture
 * time has the best source, and then the first uploaded. They're left alone if merging could lose a
 * video, or while one is still being processed.
 */
export function planMerge<T extends Copy>(items: T[]): MergePlan<T> {
  if (items.some((item) => item.status === 'pending')) {
    return { leave: 'one is still being processed' };
  }
  const videos = new Set(
    items.flatMap(({ motionSizeBytes }) => motionSizeBytes ?? []),
  );
  if (videos.size > 1) {
    return { leave: 'they have different Live Photo videos' };
  }
  const [keeper, ...copies] = [...items].sort(
    (a, b) =>
      Number(b.status === 'ready') - Number(a.status === 'ready') ||
      Number(b.motionSizeBytes !== null) - Number(a.motionSizeBytes !== null) ||
      SOURCE_RANK[a.takenAtSource] - SOURCE_RANK[b.takenAtSource] ||
      (a.id < b.id ? -1 : 1),
  );
  if (!keeper || copies.length === 0) return { leave: 'there is only one' };
  if (videos.size > 0 && keeper.motionSizeBytes === null) {
    return {
      leave: "only one that failed to process has the Live Photo's video",
    };
  }
  const best = copies.reduce(
    (a, b) =>
      SOURCE_RANK[b.takenAtSource] < SOURCE_RANK[a.takenAtSource] ? b : a,
    keeper,
  );
  return { keeper, copies, takenAtFrom: best === keeper ? null : best };
}
