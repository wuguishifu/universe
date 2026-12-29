// Pure helpers with no imports, so Node's test runner can load them from either app.

/**
 * A cut's share link on clipper-web. `v` is its visibility version: it changes whenever the cut
 * goes public or private, so a link copied after a change is one link previews haven't cached.
 * The page ignores it.
 */
export function sharePath(cutId: string, visibilityVersion: number): string {
  return `/clips/${encodeURIComponent(cutId)}?v=${visibilityVersion}`;
}

/**
 * The day a clip was recorded, e.g. "Dec 23, 2025". `recordedAt` is the recording PC's local time
 * with no offset, so it's read as written rather than converted to this one's.
 */
export function formatRecordedDate(recordedAt: string): string | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(recordedAt);
  if (!day) return null;
  const date = new Date(
    Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])),
  );
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** A clip's length, e.g. "0:42". */
export function formatDuration(durationSec: number): string {
  const total = Math.max(0, Math.round(durationSec));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a new cut is kept without its owner, e.g. "Kept automatically in 5 days." */
export function formatAutoKeep(autoKeepAt: string, now: number): string {
  const days = Math.ceil((Date.parse(autoKeepAt) - now) / DAY_MS);
  // Also once it's due: it's kept the next time clipper-service checks.
  if (days <= 1) return 'Kept automatically within a day.';
  return `Kept automatically in ${days} days.`;
}
