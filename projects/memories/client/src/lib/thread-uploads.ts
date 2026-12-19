import type { UploadEntry, UploadPurpose } from '@libs/photos-library-client';
import {
  MAX_THREAD_ITEMS,
  type ThreadItemRole,
  type UploadStatus,
} from '@projects/memories-contracts';

/**
 * Uploading into a thread: the photos library uploads to the user's library, knowing only that the
 * files are for something of the app's (`UploadPurpose`). Each is followed here until it's an item,
 * then added to its thread, in the order the files were picked.
 */

const PURPOSE = /^thread:(screenshot|context):(.+)$/;

/** What the upload queue is told files are for. */
export function threadUploadPurpose(
  threadId: string,
  role: ThreadItemRole,
  title: string,
): UploadPurpose {
  return { id: `thread:${role}:${threadId}`, title };
}

/** A file on its way into a thread. */
export type ThreadUpload = {
  /** Its upload queue entry's. */
  key: string;
  threadId: string;
  role: ThreadItemRole;
  threadTitle: string;
  /**
   * - `sending`: not all up yet.
   * - `sent`: up, but not an item yet that's known of.
   * - `item`: ready to add.
   * - `adding`: being added.
   * - `failed`: couldn't be added. It's in the library.
   * - `over`: added, or never going to be.
   */
  state: 'sending' | 'sent' | 'item' | 'adding' | 'failed' | 'over';
  uploadId?: string;
  itemId?: string;
};

/**
 * The uploads with the queue's `entries` as they are now, in the order they were picked. An entry can
 * leave the queue once it's sent (a newer batch clears finished ones, say), and its upload is still
 * followed, in its place. The same array if nothing changed.
 */
export function followEntries(
  uploads: readonly ThreadUpload[],
  entries: readonly UploadEntry<unknown>[],
): readonly ThreadUpload[] {
  const listed = new Map(entries.map((entry) => [entry.key, entry]));
  const next = uploads.flatMap((upload) => {
    const entry = listed.get(upload.key);
    if (entry) return [followEntry(upload, entry)];
    return upload.state === 'sending' || upload.state === 'over'
      ? []
      : [upload];
  });

  const known = new Set(uploads.map((upload) => upload.key));
  let previous: string | undefined;
  for (const entry of entries) {
    const [, role, threadId] = PURPOSE.exec(entry.purpose?.id ?? '') ?? [];
    if (!role || !threadId) continue;
    if (!known.has(entry.key)) {
      // After the one before it in the queue, and any since that have left the queue.
      let at = next.findIndex((upload) => upload.key === previous) + 1;
      while (at < next.length && !listed.has(next[at]?.key ?? '')) at++;
      const upload: ThreadUpload = {
        key: entry.key,
        threadId,
        role: role === 'context' ? 'context' : 'screenshot',
        threadTitle: entry.purpose?.title ?? '',
        state: 'sending',
      };
      next.splice(at, 0, followEntry(upload, entry));
    }
    previous = entry.key;
  }
  return same(uploads, next) ? uploads : next;
}

function followEntry(
  upload: ThreadUpload,
  { phase, uploadId }: UploadEntry<unknown>,
): ThreadUpload {
  switch (phase) {
    case 'uploaded':
      // Once for each upload: a retry is another.
      return uploadId === undefined || upload.uploadId === uploadId
        ? upload
        : { ...upload, state: 'sent', uploadId, itemId: undefined };
    case 'failed':
    case 'canceled':
      return upload.state === 'over' ? upload : { ...upload, state: 'over' };
    case 'queued':
    case 'uploading':
      return upload.state === 'sending'
        ? upload
        : { ...upload, state: 'sending' };
  }
}

/** The uploads with what the service says of those that are sent. */
export function followStatuses(
  uploads: readonly ThreadUpload[],
  statuses: readonly UploadStatus[],
): readonly ThreadUpload[] {
  const byId = new Map(statuses.map((status) => [status.uploadId, status]));
  const next = uploads.map((upload): ThreadUpload => {
    const status = upload.uploadId && byId.get(upload.uploadId);
    if (upload.state !== 'sent' || !status) return upload;
    if (status.state === 'failed' || status.state === 'aborted') {
      return { ...upload, state: 'over' };
    }
    if (status.state === 'duplicate') {
      // A file the library has already goes in as the item it has, unless that was deleted since.
      return status.duplicateOf
        ? { ...upload, state: 'item', itemId: status.duplicateOf }
        : { ...upload, state: 'over' };
    }
    return status.itemId
      ? { ...upload, state: 'item', itemId: status.itemId }
      : upload;
  });
  return same(uploads, next) ? uploads : next;
}

/**
 * What to add next: one thread's, of one role, up to the first that's still on its way, so they go in
 * in the order they were picked. Those that failed hold up the rest until they're retried or left out.
 * Empty when there's nothing to add yet.
 */
export function nextToAdd(uploads: readonly ThreadUpload[]): ThreadUpload[] {
  const groups = new Map<string, ThreadUpload[]>();
  for (const upload of uploads) {
    const key = `${upload.role}:${upload.threadId}`;
    groups.set(key, [...(groups.get(key) ?? []), upload]);
  }
  for (const group of groups.values()) {
    const waiting = group.findIndex(({ state }) =>
      ['sending', 'sent', 'adding', 'failed'].includes(state),
    );
    const ready = group
      .slice(0, waiting < 0 ? undefined : waiting)
      .filter(({ state }) => state === 'item');
    if (ready.length > 0) return ready.slice(0, MAX_THREAD_ITEMS);
  }
  return [];
}

/** The uploads with these ones in another state. */
export function setUploadState(
  uploads: readonly ThreadUpload[],
  keys: ReadonlySet<string>,
  state: ThreadUpload['state'],
): readonly ThreadUpload[] {
  return uploads.map((upload) =>
    keys.has(upload.key) ? { ...upload, state } : upload,
  );
}

function same(
  before: readonly ThreadUpload[],
  after: readonly ThreadUpload[],
): boolean {
  return (
    before.length === after.length && before.every((u, i) => u === after[i])
  );
}
