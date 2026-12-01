'use client';

import { cn } from 'cn';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  RotateCwIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Button, Spinner } from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { formatBytes, formatCount } from '../format';

import { useUploadQueue, useUploads } from './upload-provider';
import type { UploadEntry } from './upload-queue';

/**
 * Most unfinished uploads whose server-side state the tray follows at once (`statuses` takes
 * 500). The oldest go first; the rest are followed as those finish.
 */
const FOLLOWED = 500;

type ServerState = NonNullable<
  FunctionReturnType<typeof api.album.uploads.statuses>
>[number];

/**
 * States an upload doesn't leave, so the tray stops following it. A processing failure isn't one:
 * reprocessing the item can still make it ready.
 */
function isSettled(state: ServerState): boolean {
  if (state.state === 'failed') return state.stage === 'upload';
  return (
    state.state === 'ready' ||
    state.state === 'duplicate' ||
    state.state === 'aborted'
  );
}

type RowStatus =
  | 'waiting'
  | 'sending'
  | 'processing'
  | 'added'
  /** The album already had it, so it isn't added again. */
  | 'duplicate'
  | 'failed'
  | 'canceled';

type Row = {
  entry: UploadEntry;
  status: RowStatus;
  error?: string;
  /** Failed after it became an item: sending it again would add a second one. */
  inAlbum?: boolean;
};

/**
 * The upload queue's progress, docked at the bottom of every album page while there's anything in
 * it: sending, then processing until each file is in its album. Expands into a list of files with
 * cancel and retry.
 */
export function UploadTray() {
  const queue = useUploadQueue();
  const entries = useUploads();
  const [expanded, setExpanded] = useState(false);
  /** Finished uploads' last states, kept once they're no longer followed. */
  const [settled, setSettled] = useState<ReadonlyMap<string, ServerState>>(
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
  const statuses = useQuery(
    api.album.uploads.statuses,
    uploadIds.length > 0 ? { uploadIds } : 'skip',
  );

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
    const server = new Map<string, ServerState>(settled);
    for (const status of statuses ?? []) server.set(status.uploadId, status);
    return entries.map((entry): Row => {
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

  // A new batch replaces what's done from earlier ones (failures stay, and so does anything still
  // going), so its summary only counts what's left.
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

  if (rows.length === 0) return null;

  const count = (status: RowStatus) =>
    rows.filter((row) => row.status === status).length;
  const sending = count('waiting') + count('sending');
  const processing = count('processing');
  const added = count('added');
  const duplicates = count('duplicate');
  const failed = count('failed');
  const busy = sending + processing > 0;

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
    detail = `${formatBytes(totalBytes - sentBytes)} left · Keep this page open`;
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

  return (
    <>
      {/* Room at the end of the page, so the tray never covers the last row. */}
      <div aria-hidden className="h-28" />
      <section
        aria-label="Uploads"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] shadow-2xl backdrop-blur sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96 sm:rounded-xl sm:border sm:pb-0"
      >
        <div className="flex items-center gap-3 px-4 pt-3 pb-2">
          <StatusIcon busy={busy} failed={failed > 0} />
          <div className="min-w-0 flex-1" aria-live="polite">
            <p className="truncate font-medium">{title}</p>
            {detail && (
              <p className="truncate text-xs text-muted-foreground">{detail}</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={expanded ? 'Hide files' : 'Show files'}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronDownIcon /> : <ChevronUpIcon />}
          </Button>
          {!busy && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss"
              onClick={() => queue.remove(rows.map((row) => row.entry.key))}
            >
              <XIcon />
            </Button>
          )}
        </div>

        <ProgressBar
          value={totalBytes > 0 ? sentBytes / totalBytes : 1}
          pulsing={sending === 0 && processing > 0}
        />

        {expanded && (
          <ul className="max-h-[50dvh] overflow-y-auto py-1">
            {rows.map((row) => (
              <UploadRow
                key={row.entry.key}
                row={row}
                onCancel={() => queue.cancel(row.entry.key)}
                onRetry={() => queue.retry(row.entry.key)}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function StatusIcon({ busy, failed }: { busy: boolean; failed: boolean }) {
  if (busy) return <Spinner className="size-5 shrink-0 text-primary" />;
  if (failed) {
    return <CircleAlertIcon className="size-5 shrink-0 text-destructive" />;
  }
  return <CheckIcon className="size-5 shrink-0 text-primary" />;
}

function ProgressBar({ value, pulsing }: { value: number; pulsing: boolean }) {
  return (
    <div className="mx-4 mb-3 h-1.5 overflow-hidden rounded-full bg-muted">
      <div
        className={cn(
          'h-full rounded-full bg-primary transition-[width] duration-300',
          pulsing && 'animate-pulse',
        )}
        style={{
          width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`,
        }}
      />
    </div>
  );
}

/** Rows a new batch clears out. */
const FINISHED: ReadonlySet<RowStatus> = new Set([
  'added',
  'duplicate',
  'canceled',
]);

const STATUS_LABELS: Record<RowStatus, string> = {
  waiting: 'Waiting',
  sending: 'Sending',
  processing: 'Processing',
  added: 'Added',
  duplicate: 'Already there',
  failed: 'Failed',
  canceled: 'Canceled',
};

function UploadRow({
  row: { entry, status, error, inAlbum },
  onCancel,
  onRetry,
}: {
  row: Row;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const percent =
    entry.size > 0 ? Math.floor((entry.loaded / entry.size) * 100) : 0;
  const label = status === 'sending' ? `${percent}%` : STATUS_LABELS[status];

  return (
    <li className="flex items-center gap-3 px-4 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{entry.name}</p>
        <p
          className={cn(
            'truncate text-xs',
            status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {status === 'failed' && error ? error : formatBytes(entry.size)}
          {' · '}
          {entry.album.title}
        </p>
      </div>
      <span
        className={cn(
          'shrink-0 text-xs tabular-nums',
          status === 'added' ? 'text-primary' : 'text-muted-foreground',
        )}
      >
        {label}
      </span>
      {(status === 'waiting' || status === 'sending') && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Cancel ${entry.name}`}
          onClick={onCancel}
        >
          <XIcon />
        </Button>
      )}
      {(status === 'canceled' || (status === 'failed' && !inAlbum)) && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Retry ${entry.name}`}
          onClick={onRetry}
        >
          <RotateCwIcon />
        </Button>
      )}
    </li>
  );
}
