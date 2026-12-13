'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@libs/web-ui';

import {
  type PhotosLibraryConfig,
  usePhotosLibrary,
} from '../photos-library-context';
import { expect, ServiceRequestError } from '../service/service';

import {
  NetworkError,
  type UploadEntry,
  UploadQueue,
  type UploadsApi,
} from './upload-queue';

const UploadContext = createContext<UploadQueue | null>(null);

const NO_ENTRIES: readonly UploadEntry[] = [];

/**
 * Holds the album's upload queue for every page under the library's base path, so uploads keep
 * going while someone opens items or goes back to the list. Leaving the library (or the site) stops
 * them, so while any are going this keeps the screen awake, and asks before a link leaves the
 * library or the page unloads.
 */
export function UploadProvider({ children }: { children: React.ReactNode }) {
  const { service, basePath } = usePhotosLibrary();
  const { client } = service;
  const [queue] = useState(() => new UploadQueue(uploadsApi(client)));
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
  useLeaveGuard(sending, basePath, setLeavingTo);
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

/** The queue's calls to the service. A request that got no answer is a NetworkError, to retry. */
function uploadsApi(
  client: PhotosLibraryConfig['service']['client'],
): UploadsApi {
  const call = async <T,>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (error) {
      if (error instanceof ServiceRequestError) throw error;
      throw new NetworkError(
        error instanceof Error ? error.message : 'Lost connection',
      );
    }
  };
  return {
    start: (body) =>
      call(async () => expect(await client.uploads.start({ body }), 201)),
    signParts: (uploadId, body) =>
      call(async () =>
        expect(
          await client.uploads.signParts({ params: { uploadId }, body }),
          200,
        ),
      ),
    complete: (uploadId) =>
      call(async () => {
        expect(await client.uploads.complete({ params: { uploadId } }), 204);
      }),
    abort: (uploadId, s3UploadId) =>
      call(async () =>
        expect(
          await client.uploads.abort({
            params: { uploadId },
            body: { s3UploadId },
          }),
          200,
        ),
      ),
  };
}

function isLibraryPath(pathname: string, basePath: string): boolean {
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

/**
 * While `active`, catches clicks on links out of `basePath` and hands where they go to `onLeave`
 * instead. It listens on window, before React's own listeners, so `Link` never sees the click.
 */
function useLeaveGuard(
  active: boolean,
  basePath: string,
  onLeave: (href: string) => void,
): void {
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
        isLibraryPath(url.pathname, basePath)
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
  }, [active, basePath, onLeave]);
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
            Leaving the album cancels the files that are still uploading. Ones
            that are already up keep processing.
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
