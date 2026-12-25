import { formatRecordedDate } from '@projects/clipper-client/format';

/** What link previews name the site. */
export const SITE_NAME = 'clips.wuguishifu.dev';

/** The browser's chrome, and the bar down the side of a Discord preview. */
export const THEME_COLOR = '#8b5cf6';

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
