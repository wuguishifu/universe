/** localStorage belongs to one origin, so each app on this lib remembers its own volume. */
export const VIDEO_VOLUME_KEY = 'photos-library.video-volume';

type VolumeStorage = Pick<Storage, 'getItem' | 'setItem'>;
/** The parts of an `HTMLVideoElement` used here. */
type Video = EventTarget & { volume: number; muted: boolean };

/**
 * Use as the callback ref of a `<video>` with the browser's own controls: it starts at the volume
 * (and mute) the last one was left at, and remembers what its controls set for the next.
 */
export function rememberVolume(
  video: Video | null,
  storage: VolumeStorage | null = browserStorage(),
) {
  if (!video) return;
  restore(video, storage);
  const save = () => {
    try {
      storage?.setItem(
        VIDEO_VOLUME_KEY,
        JSON.stringify({ volume: video.volume, muted: video.muted }),
      );
    } catch {
      // Full or blocked: the video still plays, the next one just won't know.
    }
  };
  video.addEventListener('volumechange', save);
  return () => video.removeEventListener('volumechange', save);
}

/** Sets what's stored, leaving the video as it is for anything missing or not valid. */
function restore(video: Video, storage: VolumeStorage | null) {
  let stored: unknown;
  try {
    stored = JSON.parse(storage?.getItem(VIDEO_VOLUME_KEY) ?? 'null');
  } catch {
    return;
  }
  if (typeof stored !== 'object' || stored === null) return;
  // Setting a volume outside 0 to 1 throws.
  if (
    'volume' in stored &&
    typeof stored.volume === 'number' &&
    stored.volume >= 0 &&
    stored.volume <= 1
  ) {
    video.volume = stored.volume;
  }
  if ('muted' in stored && typeof stored.muted === 'boolean') {
    video.muted = stored.muted;
  }
}

function browserStorage(): VolumeStorage | null {
  try {
    return window.localStorage;
  } catch {
    // Reading it throws where the browser blocks storage.
    return null;
  }
}
