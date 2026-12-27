// Only type imports (which Node strips), so the spec can run this file on Node's type stripping.
import type { TakenAtSource } from '../media/capture-time';
import type { MediaFormat } from '../media/media-format';

/** Largest original given a date on its way out: it's held in memory while it is. */
export const MAX_DATED_BYTES = 64 * 1024 ** 2;

/** Dates that come from outside the file but are about it, unlike a guess from its album or upload. */
const FROM_OUTSIDE: ReadonlySet<TakenAtSource> = new Set([
  'sidecar',
  'filename',
]);
/** What `addCaptureDate` in @libs/photos-library-media can add one to. */
const DATEABLE: ReadonlySet<MediaFormat | undefined> = new Set([
  'jpeg',
  'png',
  'mov',
  'mp4',
]);

/**
 * Whether an item's original may have no date in it, and can be given the item's. A sidecar's date
 * wins over the file's own, so with one the file may have a date after all: only reading it tells.
 */
export function mayLackDate(item: {
  takenAtSource: TakenAtSource;
  format: MediaFormat | undefined;
  sizeBytes: number;
}): boolean {
  return (
    FROM_OUTSIDE.has(item.takenAtSource) &&
    DATEABLE.has(item.format) &&
    item.sizeBytes <= MAX_DATED_BYTES
  );
}
