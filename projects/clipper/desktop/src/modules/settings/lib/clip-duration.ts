/**
 * How far back a saved clip goes. Mirrored by `MIN_CLIP_SECONDS` and `MAX_CLIP_SECONDS` in
 * src-tauri/src/settings.rs, which clamps whatever's saved to them.
 */
export const MIN_CLIP_SECONDS = 10;
/** The longest, and the default. */
export const MAX_CLIP_SECONDS = 120;

/** The labelled marks on the clip duration slider, in seconds. */
export const CLIP_TICKS = [30, 60, 90, 120] as const;

/** How close to a tick, in seconds, a dragged value snaps to it. */
export const SNAP_SECONDS = 5;

/** `seconds` kept in range and rounded to whole seconds. */
export function clampClipSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return MAX_CLIP_SECONDS;
  return Math.min(
    MAX_CLIP_SECONDS,
    Math.max(MIN_CLIP_SECONDS, Math.round(seconds)),
  );
}

/**
 * `seconds` kept in range and rounded to whole seconds, snapped to the nearest of `ticks` when
 * within `snap` of it.
 */
export function snapClipSeconds(
  seconds: number,
  ticks: readonly number[] = CLIP_TICKS,
  snap: number = SNAP_SECONDS,
): number {
  const value = clampClipSeconds(seconds);
  let nearest: number | null = null;
  for (const tick of ticks) {
    const distance = Math.abs(tick - value);
    if (
      distance <= snap &&
      (nearest === null || distance < Math.abs(nearest - value))
    ) {
      nearest = tick;
    }
  }
  return nearest ?? value;
}

/** `seconds` as m:ss, e.g. 90 as 1:30. */
export function formatClipSeconds(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
