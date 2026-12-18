'use client';

import { cn } from 'cn';
import { ArrowLeftIcon, CircleCheckIcon, PlayIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useState, useTransition } from 'react';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  formatDuration,
  useAlbum,
  useAlbumItems,
  useItemSelection,
} from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';
import {
  Button,
  buttonVariants,
  Checkbox,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  Skeleton,
  Spinner,
} from '@libs/web-ui';

import { AlbumDateButton } from './album-date';
import { useWatchAlbum } from './album-live';
import { albumHref, itemHref } from './paths';
import { usePhotosLibrary } from './photos-library-context';
import { SelectionBar } from './selection-bar';
import { UploadButton } from './upload/upload-button';

/**
 * A page of an album's items, oldest first. Opening an item stays on this page: `@modal/(.)[itemId]`
 * shows it over the grid, so closing it comes straight back to the same scroll position. Items can be
 * selected, across pages, when the app has something to do with them (`selectionActions`).
 */
export function AlbumItems({ slug, page }: { slug: string; page: number }) {
  const router = useRouter();
  const { basePath, Mark, albumActions, selectionActions } = usePhotosLibrary();
  const { data: album, error } = useAlbum(slug);
  useWatchAlbum(album?.id);
  const items = useAlbumItems(album?.id, page);
  const selection = useItemSelection();
  const [changingPage, startChangingPage] = useTransition();

  // album/error.tsx offers to try again.
  if (error) throw error;
  if (items.error) throw items.error;
  if (album === undefined) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (album === null) {
    return (
      <Empty className="py-24">
        <EmptyHeader>
          <EmptyMedia>
            <Mark className="h-12 w-auto text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle className="font-display text-xl font-semibold">
            There&apos;s no album here
          </EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Link href={basePath} className={buttonVariants({ variant: 'link' })}>
            All albums
          </Link>
        </EmptyContent>
      </Empty>
    );
  }

  const dates = formatDateRange(album.startAt, album.endAt);
  const result = items.data;
  const pageItems = result?.items ?? [];

  const onRemoved = (count: number) => {
    selection.end();
    if (!result) return;
    // The last pages may have gone with them.
    const pageCount = Math.ceil((result.total - count) / result.pageSize);
    if (pageCount >= 1 && page > pageCount) {
      startChangingPage(() =>
        router.replace(albumHref(basePath, slug, pageCount)),
      );
    }
  };

  return (
    <>
      <header className="mb-6">
        <Link
          href={basePath}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeftIcon className="size-4" />
          All albums
        </Link>
        {/* The buttons go under the title when they'd leave it too little room. */}
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="flex-1 basis-32 font-display text-3xl font-semibold text-balance sm:text-4xl">
            {displayTitle(album.title)}
          </h1>
          <div className="mt-0.5 flex max-w-full shrink-0 flex-wrap gap-2 sm:mt-1.5">
            {selectionActions && album.itemCount > 0 && (
              <Button
                variant={selection.active ? 'secondary' : 'outline'}
                size="lg"
                aria-pressed={selection.active}
                onClick={() =>
                  selection.active ? selection.end() : selection.start()
                }
              >
                <CircleCheckIcon data-icon="inline-start" />
                <span className="max-sm:sr-only">Select</span>
              </Button>
            )}
            {albumActions?.(album)}
            <AlbumDateButton album={album} />
            <UploadButton
              album={{ id: album.id, title: displayTitle(album.title) }}
            />
          </div>
        </div>
        {album.itemCount > 0 && (
          <p className="mt-1 text-muted-foreground">
            {[dates, formatCount(album.itemCount, 'item')]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </header>

      {result?.total === 0 && (
        <Empty className="py-24">
          <EmptyHeader>
            <EmptyMedia>
              <Mark className="h-12 w-auto text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle className="font-display text-xl font-semibold">
              Nothing here yet!
            </EmptyTitle>
            <EmptyDescription className="text-base">
              Upload photos and videos to get this album started.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {result &&
        result.total > 0 &&
        page > result.pageCount &&
        !changingPage && (
          <Empty className="py-24">
            <EmptyHeader>
              <EmptyTitle className="font-display text-xl font-semibold">
                There&apos;s no page {page}
              </EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Link
                href={albumHref(basePath, slug, result.pageCount)}
                className={buttonVariants({ variant: 'link' })}
              >
                Go to the last page
              </Link>
            </EmptyContent>
          </Empty>
        )}

      {selection.active && (
        <SelectionBar selection={selection} pageItems={pageItems}>
          {selectionActions?.({ album, items: selection.items, onRemoved })}
        </SelectionBar>
      )}

      <ul
        className={cn(
          'grid grid-cols-3 gap-1 transition-opacity sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7',
          // The previous page, while this one loads.
          items.isPlaceholderData && 'opacity-60',
        )}
      >
        {pageItems.map((item) => (
          <li key={item.id}>
            {selection.active ? (
              <SelectableTile
                item={item}
                selected={selection.has(item.id)}
                onToggle={(range) =>
                  range
                    ? selection.extendTo(item, pageItems)
                    : selection.toggle(item)
                }
              />
            ) : (
              <ItemTile item={item} href={itemHref(basePath, slug, item.id)} />
            )}
          </li>
        ))}
        {result === undefined &&
          Array.from({ length: 18 }, (_, i) => (
            <li key={i} aria-hidden>
              <Skeleton className="aspect-square rounded-none bg-card" />
            </li>
          ))}
      </ul>

      {result && result.pageCount > 1 && (
        <AlbumPagination slug={slug} page={page} pageCount={result.pageCount} />
      )}
    </>
  );
}

/** Pages 1, the last, and the two either side of this one; gaps become an ellipsis. */
function AlbumPagination({
  slug,
  page,
  pageCount,
}: {
  slug: string;
  page: number;
  pageCount: number;
}) {
  const router = useRouter();
  const { basePath } = usePhotosLibrary();
  const pages = [
    ...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pageCount]),
  ]
    .filter((n) => n >= 1 && n <= pageCount)
    .sort((a, b) => a - b);
  // Client-side, but still real links (new tab, copy link).
  const linkTo = (n: number) => ({
    href: albumHref(basePath, slug, n),
    onClick: (event: React.MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) {
        return;
      }
      event.preventDefault();
      router.push(albumHref(basePath, slug, n));
    },
  });

  return (
    <Pagination className="mt-8">
      <PaginationContent>
        {page > 1 && (
          <PaginationItem>
            <PaginationPrevious {...linkTo(page - 1)} />
          </PaginationItem>
        )}
        {pages.map((n, i) => (
          <Fragment key={n}>
            {i > 0 && n - (pages[i - 1] ?? n) > 1 && (
              <PaginationItem>
                <PaginationEllipsis />
              </PaginationItem>
            )}
            <PaginationItem>
              <PaginationLink isActive={n === page} {...linkTo(n)}>
                {n}
              </PaginationLink>
            </PaginationItem>
          </Fragment>
        ))}
        {page < pageCount && (
          <PaginationItem>
            <PaginationNext {...linkTo(page + 1)} />
          </PaginationItem>
        )}
      </PaginationContent>
    </Pagination>
  );
}

/** A square thumbnail; anything that moves plays its loop while it's hovered. */
function ItemTile({ item, href }: { item: AlbumItemSummary; href: string }) {
  const [hovering, setHovering] = useState(false);
  const [looping, setLooping] = useState(false);
  const moves = item.hover !== null;

  return (
    <Link
      href={href}
      scroll={false}
      className="group relative block aspect-square overflow-hidden bg-card outline-none focus-visible:ring-3 focus-visible:ring-primary focus-visible:ring-inset"
      onPointerEnter={(e) =>
        moves && e.pointerType === 'mouse' && setHovering(true)
      }
      onPointerLeave={() => {
        setHovering(false);
        setLooping(false);
      }}
    >
      {item.thumb && (
        <img
          src={item.thumb.url}
          alt={item.name}
          loading="lazy"
          decoding="async"
          className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      )}
      {hovering && item.hover && (
        <video
          src={item.hover.url}
          autoPlay
          muted
          loop
          playsInline
          onPlaying={() => setLooping(true)}
          className={cn(
            'absolute inset-0 size-full scale-[1.03] object-cover transition-opacity',
            looping ? 'opacity-100' : 'opacity-0',
          )}
        />
      )}
      <TileHighlight />
      <TileBadges item={item} />
    </Link>
  );
}

/**
 * An item's square while selecting: clicking anywhere on it selects it, or with shift, everything
 * from the last one clicked to it.
 */
function SelectableTile({
  item,
  selected,
  onToggle,
}: {
  item: AlbumItemSummary;
  selected: boolean;
  onToggle: (range: boolean) => void;
}) {
  return (
    <label
      className="group relative block aspect-square cursor-pointer overflow-hidden bg-card select-none has-focus-visible:ring-3 has-focus-visible:ring-primary has-focus-visible:ring-inset"
      // Every click on the square ends up here, the checkbox's own (and its Space) too. The label
      // would click the checkbox again, and that click may not say whether shift was held.
      onClick={(event) => {
        event.preventDefault();
        onToggle(event.shiftKey);
      }}
    >
      {item.thumb && (
        <img
          src={item.thumb.url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={cn(
            'size-full object-cover transition-transform',
            selected && 'scale-90',
          )}
        />
      )}
      <TileHighlight />
      <TileBadges item={item} />
      <Checkbox
        checked={selected}
        aria-label={item.name}
        className="absolute top-1.5 right-1.5 size-5 rounded-full bg-background/85"
      />
    </label>
  );
}

function TileHighlight() {
  return (
    <span className="pointer-events-none absolute inset-0 bg-primary/0 transition-colors group-hover:bg-primary/10" />
  );
}

/**
 * What kind of item it is, over its square. Nothing drawn on every tile uses `backdrop-blur`: each
 * one is its own blur pass on the GPU every frame the grid scrolls, and a page of them drops frames.
 */
function TileBadges({ item }: { item: AlbumItemSummary }) {
  return (
    <>
      {item.kind === 'video' && (
        <span className="absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tabular-nums">
          <PlayIcon className="size-3 fill-current" />
          {item.durationMs !== null && formatDuration(item.durationMs)}
        </span>
      )}
      {item.isLivePhoto && <LiveBadge className="absolute top-1.5 left-1.5" />}
    </>
  );
}

export function LiveBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'rounded-md bg-background/85 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider text-primary',
        className,
      )}
    >
      LIVE
    </span>
  );
}
