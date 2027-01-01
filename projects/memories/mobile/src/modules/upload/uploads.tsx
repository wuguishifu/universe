import { useQueryClient } from '@tanstack/react-query';
import { File, Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  albumKeys,
  createUploadsApi,
  summarizeUploads,
  type UploadEntry,
  UploadQueue,
  type UploadRow,
  type UploadSummary,
  usePhotosLibraryService,
  useUploadRows,
} from '@libs/photos-library-client';

import { nativeUploads, type PickedFile } from './native-uploads';

/** How often files that are sent are checked on, while the service processes them. */
const POLL_MS = 3000;

type Uploads = {
  queue: UploadQueue<PickedFile>;
  rows: UploadRow<PickedFile>[];
  summary: UploadSummary;
};

const UploadsContext = createContext<Uploads | null>(null);

/**
 * The upload queue, for every signed-in screen, so uploads keep going from screen to screen.
 * Signing out drops it with them, canceling what's left. While files send the screen stays awake,
 * since leaving the app stops the queue. The picker's copies are deleted once they're in an album
 * or dismissed.
 */
export function UploadsProvider({ children }: { children: ReactNode }) {
  const { client } = usePhotosLibraryService();
  const [queue] = useState(
    () => new UploadQueue(createUploadsApi(client), nativeUploads),
  );
  const entries = useSyncExternalStore(queue.subscribe, queue.getSnapshot);
  const rows = useUploadRows(queue, entries, { pollMs: POLL_MS });
  const summary = summarizeUploads(rows, { keepOpen: 'Keep the app open' });

  useKeepAwake(summary.sending > 0);
  useRefreshAsAdded(rows);
  useDeletePickedFiles(entries, rows);
  useEffect(() => () => queue.cancelAll(), [queue]);

  return (
    <UploadsContext.Provider value={{ queue, rows, summary }}>
      {children}
    </UploadsContext.Provider>
  );
}

export function useUploads(): Uploads {
  const uploads = useContext(UploadsContext);
  if (!uploads) throw new Error('useUploads needs an UploadsProvider above it');
  return uploads;
}

const KEEP_AWAKE_TAG = 'uploads';

function useKeepAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    return () => void deactivateKeepAwake(KEEP_AWAKE_TAG);
  }, [active]);
}

/**
 * There are no live events, so an album is refetched once files become its items, along with the
 * album list (counts, covers), and the library, which has them all.
 */
function useRefreshAsAdded(rows: readonly UploadRow<PickedFile>[]): void {
  const queryClient = useQueryClient();
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const albums = new Set<string>();
    let added = false;
    for (const { entry, status } of rows) {
      if (status !== 'added' || seen.current.has(entry.key)) continue;
      seen.current.add(entry.key);
      added = true;
      if (entry.album) albums.add(entry.album.id);
    }
    if (!added) return;
    void queryClient.invalidateQueries({ queryKey: albumKeys.library() });
    if (albums.size === 0) return;
    for (const albumId of albums) {
      void queryClient.invalidateQueries({
        queryKey: albumKeys.items(albumId),
      });
    }
    void queryClient.invalidateQueries({ queryKey: albumKeys.albums() });
    void queryClient.invalidateQueries({ queryKey: albumKeys.bySlug() });
  }, [rows, queryClient]);
}

/**
 * The picker copies each file into the cache, and a big video's copy is big: it goes once the file
 * is in its album (or the album had it), or its row is dismissed. Until then a retry needs it.
 */
function useDeletePickedFiles(
  entries: readonly UploadEntry<PickedFile>[],
  rows: readonly UploadRow<PickedFile>[],
): void {
  const known = useRef(new Map<string, PickedFile[]>());
  useEffect(() => {
    const current = new Set(entries.map((entry) => entry.key));
    for (const [key, files] of known.current) {
      if (!current.has(key)) {
        files.forEach(deletePicked);
        known.current.delete(key);
      }
    }
    for (const { entry, status } of rows) {
      if (status === 'added' || status === 'duplicate') {
        filesOf(entry).forEach(deletePicked);
      } else {
        known.current.set(entry.key, filesOf(entry));
      }
    }
  }, [entries, rows]);
}

/** Its file, and a Live Photo's video, even one that wasn't sent with its still. */
function filesOf({ file, motion }: UploadEntry<PickedFile>): PickedFile[] {
  const video = file.motion ?? motion?.file;
  return video ? [file, video] : [file];
}

/** Only ever a copy in the app's own cache. */
function deletePicked({ uri }: PickedFile): void {
  if (!uri.startsWith(Paths.cache.uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The system clears the cache in time anyway.
  }
}
