'use client';

import { cn } from 'cn';
import {
  CloudIcon,
  FilmIcon,
  HardDriveIcon,
  MoreHorizontalIcon,
  Trash2Icon,
  UploadIcon,
} from 'lucide-react';
import { useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Spinner,
} from '@libs/web-ui';

import { formatDuration } from '../../format';
import { Thumbnail } from '../library/thumbnail';
import { formatRecordedAt, formatSize } from '../originals/view';
import {
  type LocalOriginal,
  useClipperLocal,
} from '../providers/clipper-local-provider';
import { useClipperUi } from '../providers/clipper-ui-provider';

import {
  useDeleteLocalOriginal,
  useLocalOriginals,
  useUploadLocalOriginal,
} from './queries';

/**
 * Where something is: uploaded, or only on this device. Shown only where the two are listed
 * together (an app with a local source).
 */
export function LocationBadge({
  where,
  corner = 'top-right',
}: {
  where: 'cloud' | 'local';
  /** Where on the thumbnail: the library keeps the top right for a cut's index status. */
  corner?: 'top-right' | 'bottom-left';
}) {
  const label = where === 'cloud' ? 'Uploaded' : 'On this device';
  const Icon = where === 'cloud' ? CloudIcon : HardDriveIcon;
  return (
    <span
      className={cn(
        'absolute flex size-6 items-center justify-center rounded-md bg-black/70 text-white',
        corner === 'top-right' ? 'top-2 right-2' : 'bottom-2 left-2',
      )}
      title={label}
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * A recording on this device: its frame, game, when it was recorded, how long and big it is. It
 * opens the editor, unless it's being uploaded (after which it's no longer on the device).
 */
export function LocalOriginalCard({ original }: { original: LocalOriginal }) {
  const local = useClipperLocal();
  const { Link } = useClipperUi();
  const list = useLocalOriginals();
  if (!local) return null;
  const uploading = original.upload !== null;
  const recorded = original.recordedAt && formatRecordedAt(original.recordedAt);
  const details = [
    original.durationSec !== null && formatDuration(original.durationSec),
    original.sizeBytes !== null && formatSize(original.sizeBytes),
  ].filter(Boolean);

  const frame = (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-muted">
      {original.thumbnailUrl ? (
        <Thumbnail
          src={original.thumbnailUrl}
          onExpired={() => void list.refetch()}
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          <FilmIcon className="size-8" />
        </div>
      )}
      {uploading && (
        <Badge variant="secondary" className="absolute top-2 left-2">
          <Spinner />
          {original.upload === 'uploading' ? 'Uploading…' : 'Waiting to upload'}
        </Badge>
      )}
      <LocationBadge where="local" />
      {original.durationSec !== null && (
        <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white tabular-nums">
          {formatDuration(original.durationSec)}
        </span>
      )}
    </div>
  );

  return (
    <div className="group flex flex-col gap-2">
      {uploading ? (
        <div
          className="cursor-not-allowed opacity-70"
          title="It's being uploaded, and then deleted from this device. Edit it from Clips once it's done processing."
        >
          {frame}
        </div>
      ) : (
        <Link
          href={local.routes.original(original.id)}
          className="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {frame}
        </Link>
      )}
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">
            {[original.game ?? 'No game', recorded].filter(Boolean).join(' · ')}
          </span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {details.join(' · ')}
          </span>
          {original.uploadError && (
            <span className="text-xs break-words text-destructive">
              {original.uploadError}
            </span>
          )}
        </div>
        <LocalOriginalMenu original={original} />
      </div>
    </div>
  );
}

function LocalOriginalMenu({ original }: { original: LocalOriginal }) {
  const upload = useUploadLocalOriginal(original.id);
  const [deleting, setDeleting] = useState(false);
  const busy = original.upload !== null;
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More">
            {upload.isPending ? <Spinner /> : <MoreHorizontalIcon />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {upload.available && (
            <DropdownMenuItem
              disabled={busy || upload.isPending}
              onSelect={() => upload.mutate()}
            >
              <UploadIcon />
              Upload
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            disabled={busy}
            onSelect={() => setDeleting(true)}
          >
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteLocalOriginalDialog
        id={original.id}
        open={deleting}
        onOpenChange={setDeleting}
      />
      {upload.error && (
        <p className="text-xs text-destructive">{upload.error.message}</p>
      )}
    </div>
  );
}

/** Asks before deleting a recording from this device, then deletes it. */
export function DeleteLocalOriginalDialog({
  id,
  open,
  onOpenChange,
  onDeleted,
}: {
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const remove = useDeleteLocalOriginal(id);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (remove.isPending) return;
        if (next) remove.reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this recording?</AlertDialogTitle>
          <AlertDialogDescription>
            Its file is deleted from this device. It hasn&apos;t been uploaded,
            so it can&apos;t be got back. Cuts already made from it stay.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p className="text-sm text-destructive">{remove.error.message}</p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(event) => {
              event.preventDefault();
              remove.mutate(undefined, {
                onSuccess: () => {
                  onOpenChange(false);
                  onDeleted?.();
                },
              });
            }}
          >
            {remove.isPending && <Spinner />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
