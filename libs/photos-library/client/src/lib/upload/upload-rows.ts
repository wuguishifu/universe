'use client';

import { useEffect, useMemo, useState } from 'react';

import type { UploadStatus } from '@libs/photos-library-contracts';

import { useUploadStatuses } from '../album-queries';
import { formatBytes, formatCount } from '../format';

import type { UploadEntry, UploadQueue } from './upload-queue';

/**
 * An upload tray's state, for any platform's tray: each file's status, from the queue while it
 * sends and from the service (`statuses`) while it's processed, and a summary of them all.
 */

export type UploadRowStatus =
  | 'waiting'
  | 'sending'
  | 'processing'
  | 'added'
  /** The album already had it, so it isn't added again. */
  | 'duplicate'
  | 'failed'
  | 'canceled';

export type UploadRow<F> = {
  entry: UploadEntry<F>;
  status: UploadRowStatus;
  error?: string;
  /** Failed after it became an item: sending it again would add a second one. */
  inAlbum?: boolean;
};

export const UPLOAD_ROW_LABELS: Record<UploadRowStatus, string> = {
  waiting: 'Waiting',
  sending: 'Sending',
  processing: 'Processing',
  added: 'Added',
  duplicate: 'Already there',
  failed: 'Failed',
  canceled: 'Canceled',
};

/** Whether a row offers to send its file again. */
export function canRetry(row: UploadRow<unknown>): boolean {
  return row.status === 'canceled' || (row.status === 'failed' && !row.inAlbum);
}

/** Whether a row's file is still waiting or sending, so it can be canceled. */
export function canCancel(row: UploadRow<unknown>): boolean {
  return row.status === 'waiting' || row.status === 'sending';
}

/**
 * Most unfinished uploads whose server-side state is followed at once (`statuses` takes 500). The
 * oldest go first; the rest are followed as those finish.
 */
const FOLLOWED = 500;

/** Rows a new batch clears out. */
const FINISHED: ReadonlySet<UploadRowStatus> = new Set([
  'added',
  'duplicate',
  'canceled',
]);

/**
 * States an upload doesn't leave, so it stops being followed. A processing failure isn't one:
 * reprocessing the item can still make it ready.
 */
function isSettled(state: UploadStatus): boolean {
  if (state.state === 'failed') return state.stage === 'upload';
  return (
    state.state === 'ready' ||
    state.state === 'duplicate' ||
    state.state === 'aborted'
  );
}

/**
 * The queue's files as rows. A file that's sent is followed on the service until it settles: a
 * client with live events refetches `statuses` when they say so, and one without passes
 * `pollMs`. A new batch clears what's finished from earlier ones (failures stay, and so does
 * anything still going), so the summary only counts what's left.
 */
export function useUploadRows<F>(
  queue: UploadQueue<F>,
  entries: readonly UploadEntry<F>[],
  { pollMs }: { pollMs?: number } = {},
): UploadRow<F>[] {
  /** Finished uploads' last states, kept once they're no longer followed. */
  const [settled, setSettled] = useState<ReadonlyMap<string, UploadStatus>>(
    () => new Map(),
  );

  const uploadIds = useMemo(
    () =>
      entries
        .flatMap((entry) =>
          entry.phase === 'uploaded' &&
          entry.uploadId &&
          !settled.has(entry.uploadId)
            ? [entry.uploadId]
            : [],
        )
        .slice(0, FOLLOWED),
    [entries, settled],
  );
  const { data: statuses } = useUploadStatuses(uploadIds, {
    refetchInterval: pollMs,
  });

  useEffect(() => {
    const finished = statuses?.filter(isSettled) ?? [];
    if (finished.length === 0) return;
    setSettled((previous) => {
      const next = new Map(previous);
      for (const state of finished) next.set(state.uploadId, state);
      return next;
    });
  }, [statuses]);

  const rows = useMemo(() => {
    const server = new Map<string, UploadStatus>(settled);
    for (const status of statuses ?? []) server.set(status.uploadId, status);
    return entries.map((entry): UploadRow<F> => {
      switch (entry.phase) {
        case 'queued':
          return { entry, status: 'waiting' };
        case 'uploading':
          return { entry, status: 'sending' };
        case 'failed':
          return { entry, status: 'failed', error: entry.error };
        case 'canceled':
          return { entry, status: 'canceled' };
        case 'uploaded': {
          const state = entry.uploadId && server.get(entry.uploadId);
          if (!state) return { entry, status: 'processing' };
          if (state.state === 'ready') return { entry, status: 'added' };
          if (state.state === 'duplicate') {
            return { entry, status: 'duplicate' };
          }
          if (state.state === 'failed') {
            return {
              entry,
              status: 'failed',
              error: state.error,
              inAlbum: state.stage === 'processing',
            };
          }
          if (state.state === 'aborted') return { entry, status: 'canceled' };
          return { entry, status: 'processing' };
        }
      }
    });
  }, [entries, statuses, settled]);

  const finishedEarlier = useMemo(() => {
    const latest = Math.max(0, ...rows.map((row) => row.entry.batch));
    return rows.flatMap((row) =>
      row.entry.batch < latest && FINISHED.has(row.status)
        ? [row.entry.key]
        : [],
    );
  }, [rows]);
  useEffect(() => {
    if (finishedEarlier.length > 0) queue.remove(finishedEarlier);
  }, [queue, finishedEarlier]);

  return rows;
}

export type UploadSummary = {
  title: string;
  detail: string | null;
  /** Anything still sending or processing. */
  busy: boolean;
  sending: number;
  processing: number;
  failed: number;
  /** How much of the files that are going is sent, from 0 to 1. */
  progress: number;
};

/**
 * What a tray's header says about its rows. `keepOpen` asks the user not to leave while files
 * are sending, in the platform's words ("Keep this page open").
 */
export function summarizeUploads(
  rows: readonly UploadRow<unknown>[],
  { keepOpen }: { keepOpen: string },
): UploadSummary {
  const count = (status: UploadRowStatus) =>
    rows.filter((row) => row.status === status).length;
  const sending = count('waiting') + count('sending');
  const processing = count('processing');
  const added = count('added');
  const duplicates = count('duplicate');
  const failed = count('failed');

  const live = rows.filter(
    (row) => row.status !== 'canceled' && row.status !== 'failed',
  );
  const totalBytes = live.reduce((n, row) => n + row.entry.size, 0);
  const sentBytes = live.reduce(
    (n, row) =>
      n +
      (row.status === 'waiting' || row.status === 'sending'
        ? row.entry.loaded
        : row.entry.size),
    0,
  );

  let title: string;
  let detail: string | null;
  if (sending > 0) {
    title = `Uploading ${formatCount(sending, 'file')}`;
    detail = `${formatBytes(totalBytes - sentBytes)} left · ${keepOpen}`;
  } else if (processing > 0) {
    title = `Processing ${formatCount(processing, 'file')}`;
    detail = "They'll show up in the album when they're ready";
  } else {
    title = added > 0 ? `${formatCount(added, 'item')} added` : 'Nothing added';
    detail =
      duplicates > 0
        ? `${formatCount(duplicates, 'file')} already in the album`
        : null;
  }
  if (failed > 0) {
    detail = [`${failed} failed`, detail].filter(Boolean).join(' · ');
  }

  return {
    title,
    detail,
    busy: sending + processing > 0,
    sending,
    processing,
    failed,
    progress: totalBytes > 0 ? Math.min(1, sentBytes / totalBytes) : 1,
  };
}
