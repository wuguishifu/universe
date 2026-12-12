/**
 * The players' volume, kept in localStorage so every player, on every page and after a reload,
 * starts at the level the last one was left at.
 */

export const VOLUME_STORAGE_KEY = 'clipper.player.volume';

export interface PlayerVolume {
  /** 0 to 1, as `HTMLMediaElement.volume`. */
  volume: number;
  muted: boolean;
}

export const DEFAULT_VOLUME: PlayerVolume = { volume: 1, muted: false };

type VolumeStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** What's stored, or the default for anything missing or not a volume. */
export function parseVolume(raw: string | null): PlayerVolume {
  if (!raw) return DEFAULT_VOLUME;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_VOLUME;
  }
  if (typeof value !== 'object' || value === null) return DEFAULT_VOLUME;
  const volume = 'volume' in value ? value.volume : undefined;
  const muted = 'muted' in value ? value.muted : undefined;
  return {
    volume:
      typeof volume === 'number' && Number.isFinite(volume)
        ? clampVolume(volume)
        : DEFAULT_VOLUME.volume,
    muted: typeof muted === 'boolean' ? muted : DEFAULT_VOLUME.muted,
  };
}

function same(a: PlayerVolume, b: PlayerVolume): boolean {
  return a.volume === b.volume && a.muted === b.muted;
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return DEFAULT_VOLUME.volume;
  return Math.min(Math.max(volume, 0), 1);
}

/**
 * Holds the volume and tells subscribers when it changes. `storage` is null where there's none
 * (on the server, or where the browser blocks it), and the volume then lasts only as long as the
 * page.
 */
export function createVolumeStore(storage: VolumeStorage | null) {
  let current: PlayerVolume | null = null;
  const listeners = new Set<() => void>();

  const read = (): PlayerVolume => {
    try {
      return parseVolume(storage?.getItem(VOLUME_STORAGE_KEY) ?? null);
    } catch {
      return DEFAULT_VOLUME;
    }
  };
  const emit = () => listeners.forEach((listener) => listener());

  const store = {
    /** The same object until the volume changes, as `useSyncExternalStore` needs. */
    get: (): PlayerVolume => (current ??= read()),
    set: (next: PlayerVolume) => {
      const clamped = { volume: clampVolume(next.volume), muted: next.muted };
      if (same(clamped, (current ??= read()))) return;
      current = clamped;
      try {
        storage?.setItem(VOLUME_STORAGE_KEY, JSON.stringify(clamped));
      } catch {
        // Full or blocked: the volume still holds for this page.
      }
      emit();
    },
    /** Reads the stored volume again, after another tab changed it. */
    refresh: () => {
      const next = read();
      if (current && same(current, next)) return;
      current = next;
      emit();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return store;
}

function browserStorage(): VolumeStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The volume every player shares. */
export const volumeStore = createVolumeStore(browserStorage());

let watching = false;
/** Follows changes another tab or window makes to the stored volume. */
export function watchOtherTabs() {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  window.addEventListener('storage', (event) => {
    if (event.key === VOLUME_STORAGE_KEY || event.key === null) {
      volumeStore.refresh();
    }
  });
}
