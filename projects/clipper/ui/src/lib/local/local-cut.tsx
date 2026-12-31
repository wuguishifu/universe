'use client';

import {
  DownloadIcon,
  FileQuestionIcon,
  FilmIcon,
  FolderOpenIcon,
  MoreHorizontalIcon,
  Share2Icon,
  Trash2Icon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';

import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@libs/web-ui';

import { formatDuration, formatRecordedDate } from '../../format';
import { Thumbnail } from '../library/thumbnail';
import { OriginalButtons } from '../originals/original-buttons';
import { persistVolume } from '../player/use-volume';
import {
  type LocalCut,
  useClipperLocal,
} from '../providers/clipper-local-provider';
import { useClipperUi } from '../providers/clipper-ui-provider';

import {
  DeleteLocalOriginalDialog,
  LocationBadge,
} from './local-original-card';
import {
  useDeleteLocalCut,
  useLocalCut,
  useLocalCuts,
  useLocalOriginal,
  useRevealLocalCut,
  useSaveLocalCutAs,
} from './queries';

/** Why a cut on the device can't be shared. */
const NO_SHARE =
  'Only uploaded clips have a share link. This one is only on this device.';

/** A cut on this device, as the library lists it: it opens the cut's page. */
export function LocalCutCard({ cut }: { cut: LocalCut }) {
  const { Link } = useClipperUi();
  const local = useClipperLocal();
  const cuts = useLocalCuts();
  if (!local) return null;
  const recorded = cut.recordedAt && formatRecordedDate(cut.recordedAt);
  return (
    <div className="group flex flex-col gap-2">
      <Link
        href={local.routes.cut(cut.id)}
        className="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className="relative aspect-video overflow-hidden rounded-lg bg-muted">
          {cut.thumbnailUrl ? (
            <Thumbnail
              src={cut.thumbnailUrl}
              onExpired={() => void cuts.refetch()}
            />
          ) : (
            <div className="flex size-full items-center justify-center text-muted-foreground">
              <FilmIcon className="size-8" />
            </div>
          )}
          <LocationBadge where="local" corner="bottom-left" />
          <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white tabular-nums">
            {formatDuration(cut.durationSec)}
          </span>
        </div>
      </Link>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <Link
            href={local.routes.cut(cut.id)}
            className="truncate text-sm font-medium outline-none hover:underline"
          >
            {cut.title}
          </Link>
          <span className="truncate text-xs text-muted-foreground">
            {[cut.game, recorded].filter(Boolean).join(' · ')}
          </span>
        </div>
        <LocalCutMenu cut={cut} />
      </div>
    </div>
  );
}

/** Share (which a cut on the device can't be), Show in folder and Delete. */
function LocalCutMenu({ cut }: { cut: LocalCut }) {
  const reveal = useRevealLocalCut(cut.id);
  const [deleting, setDeleting] = useState(false);
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-64">
          <DropdownMenuItem disabled className="flex-col items-start gap-0.5">
            <span className="flex items-center gap-2">
              <Share2Icon />
              Share
            </span>
            <span className="text-xs">{NO_SHARE}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => reveal.mutate()}>
            <FolderOpenIcon />
            Show in folder
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setDeleting(true)}
          >
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteLocalCutDialog
        id={cut.id}
        open={deleting}
        onOpenChange={setDeleting}
      />
      {reveal.error && (
        <p className="text-xs text-destructive">{reveal.error.message}</p>
      )}
    </div>
  );
}

/** Asks before deleting a cut from this device, then deletes it. */
function DeleteLocalCutDialog({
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
  const remove = useDeleteLocalCut(id);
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
          <AlertDialogTitle>Delete this clip?</AlertDialogTitle>
          <AlertDialogDescription>
            Its file is deleted from this device, and it can&apos;t be restored.
            The recording it was cut from isn&apos;t touched.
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

/**
 * A cut on this device's page: its video, played from the device, what it's called and about,
 * Show in folder and Delete, and the recording it was cut from, to open or delete, while that's on
 * the device. Share is there but off, saying why. `notFound` (or a plain "not
 * found") when it isn't there anymore.
 */
export function LocalClip({
  id,
  notFound = <LocalCutNotFound />,
}: {
  id: string;
  notFound?: ReactNode;
}) {
  const { routes, useNavigate } = useClipperUi();
  const navigate = useNavigate();
  const cut = useLocalCut(id);
  const reveal = useRevealLocalCut(id);
  const saveAs = useSaveLocalCutAs(id);
  const [deleting, setDeleting] = useState(false);
  const [broken, setBroken] = useState(false);

  if (cut.data === undefined) {
    return cut.isError ? (
      <Alert variant="destructive">
        <AlertTitle>Couldn&apos;t load this clip</AlertTitle>
        <AlertDescription>{cut.error.message}</AlertDescription>
      </Alert>
    ) : (
      <div className="flex flex-col gap-3">
        <Skeleton className="aspect-video w-full rounded-lg" />
        <Skeleton className="h-6 w-1/2" />
      </div>
    );
  }
  if (cut.data === null) return <>{notFound}</>;
  const recorded =
    cut.data.recordedAt && formatRecordedDate(cut.data.recordedAt);

  return (
    <div className="flex flex-col gap-4">
      {broken && (
        <Alert variant="destructive">
          <AlertTitle>The clip won&apos;t play</AlertTitle>
          <AlertDescription>
            Its file may have been moved or deleted.
          </AlertDescription>
        </Alert>
      )}
      <video
        key={cut.data.videoUrl}
        ref={persistVolume}
        src={cut.data.videoUrl}
        poster={cut.data.thumbnailUrl ?? undefined}
        controls
        playsInline
        className="aspect-video w-full rounded-lg bg-black"
        onError={() => setBroken(true)}
      />
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="text-xl font-semibold break-words">
            {cut.data.title}
          </h1>
          <p className="text-sm text-muted-foreground">
            {[cut.data.game, recorded, formatDuration(cut.data.durationSec)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="capitalize">
              {cut.data.category}
            </Badge>
            <Badge variant="secondary">On this device</Badge>
          </div>
          {cut.data.originalId !== null && (
            <LocalOriginalControls id={cut.data.originalId} />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                {/* A disabled button gets no pointer events, so the tooltip hangs off this. */}
                <span tabIndex={0}>
                  <Button variant="outline" disabled>
                    <Share2Icon />
                    Share
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{NO_SHARE}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <Button
            variant="outline"
            disabled={saveAs.isPending}
            onClick={() => saveAs.mutate()}
          >
            {saveAs.isPending ? <Spinner /> : <DownloadIcon />}
            Save as…
          </Button>
          <Button variant="outline" onClick={() => reveal.mutate()}>
            <FolderOpenIcon />
            Show in folder
          </Button>
          <Button
            variant="outline"
            className="text-destructive"
            onClick={() => setDeleting(true)}
          >
            <Trash2Icon />
            Delete
          </Button>
        </div>
      </div>
      {reveal.error && (
        <p className="text-sm text-destructive">{reveal.error.message}</p>
      )}
      {saveAs.error && (
        <p className="text-sm text-destructive">{saveAs.error.message}</p>
      )}
      <DeleteLocalCutDialog
        id={id}
        open={deleting}
        onOpenChange={setDeleting}
        onDeleted={() => navigate(routes.library, { replace: true })}
      />
    </div>
  );
}

/**
 * Opens the recording a cut was made from in the editor, or deletes it, staying on the cut. Nothing
 * once the recording isn't on the device. One being uploaded is deleted after, so it has neither.
 */
function LocalOriginalControls({ id }: { id: string }) {
  const local = useClipperLocal();
  const original = useLocalOriginal(id);
  const [deleting, setDeleting] = useState(false);
  if (!local || !original.data) return null;
  const uploading = original.data.upload !== null;
  return (
    <div className="mt-2">
      <OriginalButtons
        href={uploading ? null : local.routes.original(id)}
        openLabel="Open recording"
        deleteLabel="Delete recording"
        whyNot={
          uploading
            ? "The recording is being uploaded, and then it's deleted from this device."
            : null
        }
        onDelete={() => setDeleting(true)}
      />
      <DeleteLocalOriginalDialog
        id={id}
        open={deleting}
        onOpenChange={setDeleting}
      />
    </div>
  );
}

function LocalCutNotFound() {
  const { Link, routes } = useClipperUi();
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestionIcon />
        </EmptyMedia>
        <EmptyTitle>This clip isn&apos;t on this device</EmptyTitle>
        <EmptyDescription>It was deleted or moved.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={routes.library}>Your clips</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
