'use client';

import { useConvex } from 'convex/react';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { UploadQueue, type UploadEntry } from './upload-queue';

const UploadContext = createContext<UploadQueue | null>(null);

const NO_ENTRIES: readonly UploadEntry[] = [];

/**
 * Holds the album's upload queue for every page under /album, so uploads keep going while someone
 * opens items or goes back to the list. Leaving /album (or the site) stops them, so while any are
 * going this keeps the screen awake and asks before the page unloads.
 */
export function UploadProvider({ children }: { children: React.ReactNode }) {
  const convex = useConvex();
  const [queue] = useState(() => new UploadQueue(convex));
  const entries = useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    () => NO_ENTRIES,
  );
  const sending = entries.some(
    (entry) => entry.phase === 'queued' || entry.phase === 'uploading',
  );
  useKeepAwake(sending);
  // Leaving /album in the app unmounts this: stop, rather than send with no tray to show it.
  useEffect(() => () => queue.cancelAll(), [queue]);

  return (
    <UploadContext.Provider value={queue}>{children}</UploadContext.Provider>
  );
}

export function useUploadQueue(): UploadQueue {
  const queue = useContext(UploadContext);
  if (!queue) throw new Error('useUploadQueue needs an UploadProvider');
  return queue;
}

export function useUploads(): readonly UploadEntry[] {
  const queue = useUploadQueue();
  return useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    () => NO_ENTRIES,
  );
}

/** A screen wake lock while `active` (taken again whenever the page comes back), and an unload prompt. */
function useKeepAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    const acquire = async () => {
      if (!('wakeLock' in navigator) || document.hidden || lock) return;
      try {
        const acquired = await navigator.wakeLock.request('screen');
        if (stopped) {
          await acquired.release();
          return;
        }
        lock = acquired;
        // The browser releases it when the page is hidden.
        lock.addEventListener('release', () => {
          lock = undefined;
        });
      } catch {
        // Low battery, or not allowed: uploads still go, the screen may just sleep.
      }
    };
    const onVisibilityChange = () => void acquire();
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
      void lock?.release();
    };
  }, [active]);
}
