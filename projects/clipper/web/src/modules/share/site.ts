/** What link previews name the site. */
export const SITE_NAME = 'clips.wuguishifu.dev';

/** The browser's chrome, and the bar down the side of a Discord preview. */
export const THEME_COLOR = '#8b5cf6';

/**
 * A cut's share link. `v` is its visibility version: it changes whenever the cut goes public or
 * private, so a link copied after a change is one link previews haven't cached. The page ignores it.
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

/** What a share link's preview says under its title: "<game> · <name> · <date>", what's known. */
export function shareDescription(cut: {
  game: string | null;
  displayName: string | null;
  recordedAt: string | null;
}): string {
  return [
    cut.game,
    cut.displayName,
    cut.recordedAt && formatRecordedDate(cut.recordedAt),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** A thumbnail's size: clipper-service scales the cut to at most 1280 wide, keeping it even. */
export function thumbnailSize(video: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const width = Math.min(1280, video.width);
  const height = 2 * Math.round((video.height * width) / video.width / 2);
  return { width, height };
}
