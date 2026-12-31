import {
  MIN_EDIT_SEC,
  type OriginalDetail,
  SEGMENT_LIMITS,
} from '@projects/clipper-contracts';

import { parsePage } from '../library/view';

/** What the list of originals shows: a page (from 1), of one game or all of them. */
export type OriginalsView = { page: number; game?: string };

/** Reads the list's view from its query string: `?page=`, `?game=`. */
export function parseOriginalsView(params: {
  get(name: string): string | null;
}): OriginalsView {
  return {
    page: parsePage(params.get('page')),
    game: params.get('game') || undefined,
  };
}

/** The link to a view of the list. What it leaves out (page 1, every game) is the default. */
export function originalsHref(pathname: string, view: OriginalsView): string {
  const params = new URLSearchParams();
  if (view.game !== undefined) params.set('game', view.game);
  if (view.page !== 1) params.set('page', String(view.page));
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** The part of an original a cut by hand takes, in seconds. */
export type CutRange = { startSec: number; endSec: number };

export type Handle = 'start' | 'end';

/**
 * Where the editor's range starts: the middle half of the original, so it stays the middle when
 * recordings get longer or shorter. An original too short for that takes all of it.
 */
export function defaultRange(durationSec: number): CutRange {
  const range = { startSec: durationSec * 0.25, endSec: durationSec * 0.75 };
  if (range.endSec - range.startSec >= MIN_EDIT_SEC) return range;
  return { startSec: 0, endSec: Math.max(0, durationSec) };
}

/**
 * A suggestion's moment as the editor's range: within the original, and at least `MIN_EDIT_SEC`
 * long, growing past its end (or, at the original's end, before its start) if it's shorter.
 */
export function suggestionRange(
  suggestion: CutRange,
  durationSec: number,
): CutRange {
  if (durationSec <= MIN_EDIT_SEC) return { startSec: 0, endSec: durationSec };
  const startSec = clamp(suggestion.startSec, 0, durationSec - MIN_EDIT_SEC);
  const endSec = clamp(suggestion.endSec, startSec + MIN_EDIT_SEC, durationSec);
  return { startSec, endSec };
}

/**
 * The range with one handle moved to `toSec`: kept within the original, and at least
 * `MIN_EDIT_SEC` from the other handle, which never moves.
 */
export function moveHandle(
  range: CutRange,
  handle: Handle,
  toSec: number,
  durationSec: number,
): CutRange {
  if (handle === 'start') {
    const latest = Math.max(0, range.endSec - MIN_EDIT_SEC);
    return { ...range, startSec: clamp(toSec, 0, latest) };
  }
  const earliest = Math.min(durationSec, range.startSec + MIN_EDIT_SEC);
  return { ...range, endSec: clamp(toSec, earliest, durationSec) };
}

/** The range with one handle moved by `deltaSec` (a frame, or a second), as moveHandle keeps it. */
export function nudgeHandle(
  range: CutRange,
  handle: Handle,
  deltaSec: number,
  durationSec: number,
): CutRange {
  const from = handle === 'start' ? range.startSec : range.endSec;
  return moveHandle(range, handle, from + deltaSec, durationSec);
}

/**
 * A cut's title until its owner changes it: the game and when it was recorded, e.g. "Valorant Dec
 * 8, 9:41 PM", or "Clip" for a recording of no game. `recordedAt` is the recording PC's local time
 * with no offset, so it's read as written.
 */
export function defaultTitle(
  game: string | null,
  recordedAt: string | null,
): string {
  const name = game ?? 'Clip';
  const when = recordedAt && formatRecordedAt(recordedAt);
  return (when ? `${name} ${when}` : name).slice(
    0,
    SEGMENT_LIMITS.maxTitleLength,
  );
}

/** When a recording was made, e.g. "Dec 8, 9:41 PM", read as written (it has no offset). */
export function formatRecordedAt(recordedAt: string): string | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(recordedAt);
  if (!parts) return null;
  const [, year, month, day, hour, minute] = parts.map(Number);
  const date = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0),
  );
  const formatted = date.toLocaleString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  // Some ICU versions put a narrow no-break space before AM/PM: a title gets a plain one.
  return formatted.replace(/\s+/g, ' ');
}

/** A time in the editor, to the hundredth: "1:23.45". */
export function formatTimecode(seconds: number): string {
  const hundredths = Math.max(0, Math.round(seconds * 100));
  const minutes = Math.floor(hundredths / 6000);
  const rest = (hundredths % 6000) / 100;
  return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`;
}

/** Where a cut is in its original, e.g. "0:05.00–0:20.00". */
export function formatCutRange(cut: CutRange): string {
  return `${formatTimecode(cut.startSec)}–${formatTimecode(cut.endSec)}`;
}

/** A cut drawn on an original's timeline: one Clipper made, or one made on the device. */
export type TimelineCut = CutRange & {
  id: string;
  title: string;
  /** One of Clipper's that's been kept, which its band marks. */
  kept?: boolean;
};

/** The cuts Clipper made of an original, as its timeline draws them. */
export function aiCutsOf(
  original: Pick<OriginalDetail, 'aiCuts'>,
): TimelineCut[] {
  return original.aiCuts.map(({ cutId, title, startSec, endSec, kept }) => ({
    id: cutId,
    title,
    startSec,
    endSec,
    // A service that doesn't say yet isn't taken to mean it's kept.
    kept: kept === true,
  }));
}

/** The original once the cut `cutId` is kept. */
export function withKeptAiCut(
  original: OriginalDetail,
  cutId: string,
): OriginalDetail {
  if (!original.aiCuts.some((cut) => cut.cutId === cutId)) return original;
  return {
    ...original,
    aiCuts: original.aiCuts.map((cut) =>
      cut.cutId === cutId ? { ...cut, kept: true } : cut,
    ),
  };
}

/** The original once the cut `cutId` is deleted: without it, and counting one cut fewer. */
export function withoutAiCut(
  original: OriginalDetail,
  cutId: string,
): OriginalDetail {
  const aiCuts = original.aiCuts.filter((cut) => cut.cutId !== cutId);
  if (aiCuts.length === original.aiCuts.length) return original;
  return {
    ...original,
    aiCuts,
    aiCutCount: Math.max(0, original.aiCutCount - 1),
  };
}

/** A file's size, e.g. "2.4 GB" or "812 MB". */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
