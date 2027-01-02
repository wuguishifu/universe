'use client';

import { cn } from 'cn';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  RotateCwIcon,
  XIcon,
} from 'lucide-react';
import { useState } from 'react';

import {
  canCancel,
  canRetry,
  formatBytes,
  summarizeUploads,
  UPLOAD_ROW_LABELS,
  type UploadRow,
  useUploadRows,
} from '@libs/photos-library-client';
import { Button, Progress, Spinner } from '@libs/web-ui';

import { useUploadQueue, useUploads } from './upload-provider';

/**
 * The upload queue's progress, docked at the bottom of every page while there's anything in
 * it: sending, then processing until each file is listed. Expands into a list of files with
 * cancel and retry.
 */
export function UploadTray() {
  const queue = useUploadQueue();
  const entries = useUploads();
  const [expanded, setExpanded] = useState(false);
  // Refetched when the user's uploads move on (album-live.tsx).
  const rows = useUploadRows(queue, entries);

  if (rows.length === 0) return null;

  const { title, detail, busy, sending, processing, failed, progress } =
    summarizeUploads(rows, { keepOpen: 'Keep this page open' });

  return (
    <>
      {/* Room at the end of the page, so the tray never covers the last row. */}
      <div aria-hidden className="h-28" />
      <section
        ref={publishTop}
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
          value={progress}
          pulsing={sending === 0 && processing > 0}
        />

        {expanded && (
          <ul className="max-h-[50dvh] overflow-y-auto py-1">
            {rows.map((row) => (
              <UploadRowItem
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

/** Keeps how far up the screen the tray reaches in `--upload-tray-top`, for what floats above it. */
function publishTop(tray: HTMLElement | null) {
  if (!tray) return;
  const { style } = document.documentElement;
  const publish = () => {
    const bottom = parseFloat(getComputedStyle(tray).bottom) || 0;
    style.setProperty('--upload-tray-top', `${bottom + tray.offsetHeight}px`);
  };
  publish();
  const observer = new ResizeObserver(publish);
  observer.observe(tray);
  return () => {
    observer.disconnect();
    style.removeProperty('--upload-tray-top');
  };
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
    <Progress
      value={Math.round(Math.min(1, Math.max(0, value)) * 100)}
      className={cn('mx-4 mb-3 h-1.5 w-auto', pulsing && 'animate-pulse')}
    />
  );
}

function UploadRowItem({
  row,
  onCancel,
  onRetry,
}: {
  row: UploadRow<File>;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const { entry, status, error } = row;
  const percent =
    entry.size > 0 ? Math.floor((entry.loaded / entry.size) * 100) : 0;
  const label =
    status === 'sending' ? `${percent}%` : UPLOAD_ROW_LABELS[status];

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
          {entry.motion && ' · Live Photo'}
          {' · '}
          {entry.album?.title ?? 'Library'}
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
      {canCancel(row) && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Cancel ${entry.name}`}
          onClick={onCancel}
        >
          <XIcon />
        </Button>
      )}
      {canRetry(row) && (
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
