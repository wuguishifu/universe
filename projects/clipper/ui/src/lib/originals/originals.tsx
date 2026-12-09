'use client';

import { cn } from 'cn';
import {
  DownloadIcon,
  FilmIcon,
  MoreHorizontalIcon,
  ScissorsIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
} from '@libs/web-ui';
import type { Original } from '@projects/clipper-contracts';

import { formatDuration } from '../../format';
import { Grid, LibraryPagination, Thumbnail } from '../library/clip-grid';
import { useClipperUi } from '../providers/clipper-ui-provider';
import { ServiceErrorState } from '../service/service-error-state';

import { DeleteOriginalDialog, useSaveOriginal } from './original-actions';
import {
  useDetectOriginal,
  useOriginalGames,
  useOriginalsPage,
} from './queries';
import {
  canAutoDetect,
  formatRecordedAt,
  formatSize,
  type OriginalsView,
  originalsHref,
  parseOriginalsView,
} from './view';

/** Radix's Select can't hold an empty value, so "all" is this instead. */
const ALL = '__all__';

/**
 * The signed-in user's originals that are still uploaded, newest recording first, a page at a time
 * (`?page=`), of one game (`?game=`) or all of them. Each opens the editor, which cuts it by hand.
 * A page past the end is swapped for the last one.
 */
export function Originals() {
  const { routes, useNavigate, useSearchParams } = useClipperUi();
  const navigate = useNavigate();
  const view = parseOriginalsView(useSearchParams());
  const page = useOriginalsPage(view);
  const games = useOriginalGames();

  const pageCount = page.isPlaceholderData ? undefined : page.data?.pageCount;
  const current = originalsHref(routes.originals, view);
  const shown =
    pageCount !== undefined && pageCount > 0 && view.page > pageCount
      ? originalsHref(routes.originals, { ...view, page: pageCount })
      : current;
  useEffect(() => {
    if (shown !== current) navigate(shown, { replace: true });
  }, [shown, current, navigate]);

  if (page.data === undefined) {
    return page.isError ? (
      <ServiceErrorState
        error={page.error}
        title="Couldn't load your originals"
        onRetry={() => void page.refetch()}
      />
    ) : (
      <OriginalsSkeleton />
    );
  }

  const { total, originals } = page.data;
  if (total === 0 && view.game === undefined) {
    return (
      <Empty className="min-h-[60svh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FilmIcon />
          </EmptyMedia>
          <EmptyTitle>No originals</EmptyTitle>
          <EmptyDescription>
            Recordings Clipper uploads show up here, to cut by hand.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const show = (change: Partial<OriginalsView>) => {
    navigate(originalsHref(routes.originals, { ...view, ...change, page: 1 }));
    window.scrollTo({ top: 0 });
  };
  // A game from an old link that has no originals left stays listed, so the picker can show it.
  const gameOptions = [...(games.data?.games ?? [])];
  if (
    view.game !== undefined &&
    !gameOptions.some((g) => g.game === view.game)
  ) {
    gameOptions.push({ game: view.game, count: 0 });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold">Originals</h1>
        <span className="text-sm text-muted-foreground tabular-nums">
          {total.toLocaleString()} {total === 1 ? 'recording' : 'recordings'}
        </span>
      </div>
      <p className="-mt-4 text-sm text-muted-foreground">
        The recordings you uploaded. Cut one by hand, and it&apos;s deleted once
        its cut is up.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={view.game ?? ALL}
          onValueChange={(value) =>
            show({ game: value === ALL ? undefined : value })
          }
        >
          <SelectTrigger aria-label="Game" className="max-w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All games</SelectItem>
            {gameOptions.map(({ game, count }) => (
              <SelectItem key={game} value={game}>
                {game}
                <span className="text-muted-foreground tabular-nums [[data-slot=select-value]_&]:hidden">
                  {count.toLocaleString()}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div
        className={cn(
          'transition-opacity',
          page.isPlaceholderData && 'opacity-60',
        )}
        aria-busy={page.isPlaceholderData}
      >
        {originals.length === 0 ? (
          <Empty className="min-h-[40svh]">
            <EmptyHeader>
              <EmptyTitle>No originals of this game</EmptyTitle>
            </EmptyHeader>
            <Button variant="outline" onClick={() => show({ game: undefined })}>
              Show all games
            </Button>
          </Empty>
        ) : (
          <Grid>
            {originals.map((original) => (
              <OriginalCard
                key={original.clipId}
                original={original}
                onExpired={() => void page.refetch({ cancelRefetch: false })}
              />
            ))}
          </Grid>
        )}
      </div>
      {page.data.pageCount > 1 && (
        <LibraryPagination
          page={Math.min(view.page, page.data.pageCount)}
          pageCount={page.data.pageCount}
          hrefFor={(target) =>
            originalsHref(routes.originals, { ...view, page: target })
          }
        />
      )}
    </div>
  );
}

export function OriginalsSkeleton() {
  return (
    <Grid>
      {Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="aspect-video w-full rounded-lg" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ))}
    </Grid>
  );
}

/**
 * An original: its frame, game, when it was recorded, how long and big it is, and how many clips
 * Clipper cut from it. It opens the editor once it's through the pipeline.
 */
function OriginalCard({
  original,
  onExpired,
}: {
  original: Original;
  onExpired: () => void;
}) {
  const { Link, routes } = useClipperUi();
  const processing = original.status === 'processing';
  const recorded = original.recordedAt && formatRecordedAt(original.recordedAt);
  const details = [
    formatDuration(original.durationSec),
    original.sizeBytes !== null && formatSize(original.sizeBytes),
    `${original.aiCutCount} ${original.aiCutCount === 1 ? 'clip' : 'clips'}`,
  ].filter(Boolean);

  const frame = (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-muted">
      {original.thumbnailUrl ? (
        <Thumbnail src={original.thumbnailUrl} onExpired={onExpired} />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          <FilmIcon className="size-8" />
        </div>
      )}
      <StatusBadge original={original} />
      <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white tabular-nums">
        {formatDuration(original.durationSec)}
      </span>
    </div>
  );

  return (
    <div className="group flex flex-col gap-2">
      {processing ? (
        <div
          className="cursor-not-allowed opacity-70"
          title="Clipper is still going through this recording. It can be cut once that's done."
        >
          {frame}
        </div>
      ) : (
        <Link
          href={routes.original(original.clipId)}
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
        </div>
        <OriginalMenu original={original} />
      </div>
    </div>
  );
}

function StatusBadge({ original }: { original: Original }) {
  const failed = original.edit?.state === 'failed';
  if (original.status === 'processing') {
    return (
      <Badge variant="secondary" className="absolute top-2 left-2">
        <Spinner />
        Processing…
      </Badge>
    );
  }
  if (original.status === 'cutting') {
    return (
      <Badge variant="secondary" className="absolute top-2 left-2">
        <ScissorsIcon />
        Cutting…
      </Badge>
    );
  }
  if (original.status === 'detecting') {
    return (
      <Badge variant="secondary" className="absolute top-2 left-2">
        <Spinner />
        Detecting…
      </Badge>
    );
  }
  if (original.detectState === 'done' && original.aiCutCount === 0) {
    return (
      <Badge variant="secondary" className="absolute top-2 left-2">
        <SparklesIcon />
        Detected
      </Badge>
    );
  }
  if (failed) {
    return (
      <Badge variant="destructive" className="absolute top-2 left-2">
        Cut failed
      </Badge>
    );
  }
  return null;
}

/**
 * Download, Auto detect (for one the pipeline cut nothing from) and Delete original. One in the
 * pipeline, being cut or being auto detected can't be deleted until that's done (the service would
 * refuse).
 */
function OriginalMenu({ original }: { original: Original }) {
  const download = useSaveOriginal(original.clipId);
  const detect = useDetectOriginal(original.clipId);
  const [deleting, setDeleting] = useState(false);
  const busy =
    original.status === 'processing' ||
    original.status === 'cutting' ||
    original.status === 'detecting';
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More">
            {download.isPending ? <Spinner /> : <MoreHorizontalIcon />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={download.isPending}
            onSelect={download.save}
          >
            <DownloadIcon />
            Download
          </DropdownMenuItem>
          {canAutoDetect(original) && (
            <DropdownMenuItem
              disabled={detect.isPending}
              onSelect={() => detect.mutate()}
            >
              <SparklesIcon />
              Auto detect
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            disabled={busy}
            onSelect={() => setDeleting(true)}
          >
            <Trash2Icon />
            Delete original
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteOriginalDialog
        clipId={original.clipId}
        aiCutCount={original.aiCutCount}
        open={deleting}
        onOpenChange={setDeleting}
      />
      {download.error && (
        <p className="text-xs text-destructive">{download.error.message}</p>
      )}
      {detect.error && (
        <p className="text-xs text-destructive">{detect.error.message}</p>
      )}
    </div>
  );
}
