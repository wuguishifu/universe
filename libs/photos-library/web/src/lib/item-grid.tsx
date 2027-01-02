'use client';

import { cn } from 'cn';
import { PlayIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ComponentProps, Fragment, type ReactNode, useState } from 'react';

import { formatDuration } from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';
import {
  buttonVariants,
  Checkbox,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  Skeleton,
} from '@libs/web-ui';

const GRID =
  'grid grid-cols-3 gap-1 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7';

/** Where a grid of items goes, until it's known what's in it. */
export function ItemGridSkeleton() {
  return (
    <ul className={GRID}>
      {Array.from({ length: 18 }, (_, i) => (
        <li key={i} aria-hidden>
          <Skeleton className="aspect-square rounded-none bg-card" />
        </li>
      ))}
    </ul>
  );
}

/** For a page past the last. */
export function NoSuchPage({
  page,
  lastPageHref,
}: {
  page: number;
  lastPageHref: string;
}) {
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyTitle className="font-display text-xl font-semibold">
          There&apos;s no page {page}
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Link
          href={lastPageHref}
          className={buttonVariants({ variant: 'link' })}
        >
          Go to the last page
        </Link>
      </EmptyContent>
    </Empty>
  );
}

/** Pages 1, the last, and the two either side of this one; gaps become an ellipsis. */
export function PageLinks({
  page,
  pageCount,
  hrefFor,
}: {
  page: number;
  pageCount: number;
  hrefFor: (page: number) => string;
}) {
  const router = useRouter();
  const pages = [
    ...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pageCount]),
  ]
    .filter((n) => n >= 1 && n <= pageCount)
    .sort((a, b) => a - b);
  // Client-side, but still real links (new tab, copy link).
  const linkTo = (n: number) => ({
    href: hrefFor(n),
    onClick: (event: React.MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) {
        return;
      }
      event.preventDefault();
      router.push(hrefFor(n));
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

/**
 * A square thumbnail; anything that moves plays its loop while it's hovered. With `onSelect`, hovering
 * it also shows an empty circle where a selected one's is, to start selecting with it.
 */
export function ItemTile({
  item,
  href,
  mark,
  waiting = false,
  onSelect,
}: {
  item: AlbumItemSummary;
  href: string;
  /** The app's own badge, in the bottom left corner. */
  mark?: ReactNode;
  /** Whether to hold off loading its thumbnail. */
  waiting?: boolean;
  onSelect?: () => void;
}) {
  const [hovering, setHovering] = useState(false);
  const [looping, setLooping] = useState(false);
  const moves = item.hover !== null;

  return (
    <div
      className="group relative aspect-square overflow-hidden bg-muted"
      onPointerEnter={(e) =>
        moves && e.pointerType === 'mouse' && setHovering(true)
      }
      onPointerLeave={() => {
        setHovering(false);
        setLooping(false);
      }}
    >
      <Link
        href={href}
        scroll={false}
        className="block size-full outline-none focus-visible:ring-3 focus-visible:ring-primary focus-visible:ring-inset"
      >
        {item.thumb && !waiting && (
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
        <TileBadges item={item} mark={mark} />
      </Link>
      {onSelect && (
        <SelectCircle
          checked={false}
          aria-label={`Select ${item.name}`}
          // The page's Select is there for the keyboard, which would stop twice on every square.
          tabIndex={-1}
          // Nor is it there for a finger, which would hit it without having seen it.
          className="pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
          onClick={onSelect}
        />
      )}
    </div>
  );
}

/**
 * An item's square while selecting: clicking anywhere on it selects it, or with shift, everything
 * from the last one clicked to it.
 */
export function SelectableTile({
  item,
  selected,
  mark,
  waiting = false,
  onToggle,
}: {
  item: AlbumItemSummary;
  mark?: ReactNode;
  /** Whether to hold off loading its thumbnail. */
  waiting?: boolean;
  selected: boolean;
  onToggle: (range: boolean) => void;
}) {
  return (
    <label
      className="group relative block aspect-square cursor-pointer overflow-hidden bg-muted select-none has-focus-visible:ring-3 has-focus-visible:ring-primary has-focus-visible:ring-inset"
      // Every click on the square ends up here, the checkbox's own (and its Space) too. The label
      // would click the checkbox again, and that click may not say whether shift was held.
      onClick={(event) => {
        event.preventDefault();
        onToggle(event.shiftKey);
      }}
    >
      {item.thumb && !waiting && (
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
      <TileBadges item={item} mark={mark} />
      <SelectCircle checked={selected} aria-label={item.name} />
    </label>
  );
}

/** In the corner of a square. Always light on dark until it's checked, whatever's in the photo. */
function SelectCircle({
  className,
  ...props
}: ComponentProps<typeof Checkbox>) {
  return (
    <Checkbox
      className={cn(
        'absolute top-1.5 right-1.5 size-5 rounded-full border-2 border-white/90 bg-black/35 shadow-sm dark:bg-black/35 data-[state=unchecked]:hover:bg-black/55',
        className,
      )}
      {...props}
    />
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
function TileBadges({
  item,
  mark,
}: {
  item: AlbumItemSummary;
  mark: ReactNode;
}) {
  return (
    <>
      {item.kind === 'video' && (
        <span className="absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tabular-nums">
          <PlayIcon className="size-3 fill-current" />
          {item.durationMs !== null && formatDuration(item.durationMs)}
        </span>
      )}
      {item.isLivePhoto && <LiveBadge className="absolute top-1.5 left-1.5" />}
      {mark && <span className="absolute bottom-1.5 left-1.5">{mark}</span>}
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
