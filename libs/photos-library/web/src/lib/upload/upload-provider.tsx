'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  createUploadsApi,
  type UploadEntry,
  UploadQueue,
} from '@libs/photos-library-client';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@libs/web-ui';

import { usePhotosLibrary } from '../photos-library-context';

import { browserUploads } from './browser-uploads';

const UploadContext = createContext<UploadQueue<File> | null>(null);

const NO_ENTRIES: readonly UploadEntry<File>[] = [];

/**
 * Holds the upload queue for every page of the library, so uploads keep
 * going while someone opens items or goes back to the list. Leaving the library (or the site) stops
 * them, so while any are going this keeps the screen awake, and asks before a link leaves the
 * library or the page unloads.
 */
export function UploadProvider({ children }: { children: React.ReactNode }) {
  const { service, basePath, otherPaths, startPartUpload } = usePhotosLibrary();
  const { client } = service;
  const [queue] = useState(
    () =>
      new UploadQueue(
        createUploadsApi(client, startPartUpload),
        browserUploads,
      ),
  );
  const entries = useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    () => NO_ENTRIES,
  );
  const sending = entries.some(
    (entry) => entry.phase === 'queued' || entry.phase === 'uploading',
  );
  useKeepAwake(sending);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  useLeaveGuard(sending, [basePath, ...(otherPaths ?? [])], setLeavingTo);
  // Leaving the library in the app unmounts this: stop, rather than send with no tray to show it. Links
  // ask first; the back button and signing out don't.
  useEffect(() => () => queue.cancelAll(), [queue]);

  return (
    <UploadContext.Provider value={queue}>
      {children}
      <LeaveDialog href={leavingTo} onClose={() => setLeavingTo(null)} />
    </UploadContext.Provider>
  );
}

export function useUploadQueue(): UploadQueue<File> {
  const queue = useContext(UploadContext);
  if (!queue) throw new Error('useUploadQueue needs an UploadProvider');
  return queue;
}

export function useUploads(): readonly UploadEntry<File>[] {
  const queue = useUploadQueue();
  return useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    () => NO_ENTRIES,
  );
}

function isLibraryPath(pathname: string, paths: readonly string[]): boolean {
  return paths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/**
 * While `active`, catches clicks on links out of the library's `paths` and hands where they go to `onLeave`
 * instead. It listens on window, before React's own listeners, so `Link` never sees the click.
 */
function useLeaveGuard(
  active: boolean,
  paths: readonly string[],
  onLeave: (href: string) => void,
): void {
  // Kept in a ref: it's a new array each render, which mustn't resubscribe the listener.
  const current = useRef(paths);
  useEffect(() => {
    current.current = paths;
  });
  useEffect(() => {
    if (!active) return;
    const onClick = (event: MouseEvent) => {
      // Modified clicks open a new tab or window, and leave this page be.
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const link =
        event.target instanceof Element
          ? event.target.closest('a[href]')
          : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      if (
        (link.target && link.target !== '_self') ||
        link.hasAttribute('download')
      ) {
        return;
      }
      const url = new URL(link.href);
      // Another site is a whole page load, which `beforeunload` asks about.
      if (
        url.origin !== window.location.origin ||
        isLibraryPath(url.pathname, current.current)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onLeave(url.pathname + url.search + url.hash);
    };
    window.addEventListener('click', onClick, { capture: true });
    return () =>
      window.removeEventListener('click', onClick, { capture: true });
  }, [active, onLeave]);
}

/** Asks before following a link out of the library while files are still sending. */
function LeaveDialog({
  href,
  onClose,
}: {
  href: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  return (
    <Dialog open={href !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Leave while uploading?</DialogTitle>
          <DialogDescription>
            Leaving cancels the files that are still uploading. Ones that are
            already up keep processing.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep uploading
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (href) router.push(href);
              onClose();
            }}
          >
            Leave and cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
