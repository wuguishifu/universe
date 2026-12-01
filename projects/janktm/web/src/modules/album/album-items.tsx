'use client';

import { cn } from 'cn';
import { usePaginatedQuery, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  PlayIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Spinner } from '@libs/web-ui';
import { api, type Id } from '@platform/convex-contracts';

import { MonitorMark } from '../brand/logo';

import { AlbumDateButton } from './album-date';
import { duplicatesHref } from './album-duplicates';
import {
  displayTitle,
  formatCount,
  formatDateRange,
  formatDuration,
} from './format';
import { LoadMoreSentinel } from './load-more-sentinel';
import { UploadButton } from './upload/upload-button';
import { useSigningWindow } from './use-signing-window';

type Item = FunctionReturnType<typeof api.album.items.list>['page'][number];

const PAGE_SIZE = 60;

/**
 * An album's items, oldest first, loading more as the end scrolls into view. Opening an item
 * stays on this page: `@modal/(.)[itemId]` shows it over the grid, so closing it comes straight
 * back to the same scroll position.
 */
export function AlbumItems({ slug }: { slug: string }) {
  const signingWindow = useSigningWindow();
  const album = useQuery(api.album.albums.get, { slug, signingWindow });
  const { results, status, loadMore } = usePaginatedQuery(
    api.album.items.list,
    album ? { albumId: album.id, signingWindow } : 'skip',
    { initialNumItems: PAGE_SIZE },
  );

  if (album === undefined) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (album === null) {
    return (
      <div className="flex flex-col items-center gap-4 py-24 text-center">
        <MonitorMark className="h-12 w-auto text-muted-foreground" />
        <p className="text-muted-foreground">There&apos;s no album here.</p>
        <Link
          href="/album"
          className="text-primary underline-offset-4 hover:underline"
        >
          All albums
        </Link>
      </div>
    );
  }

  const dates = formatDateRange(album.startAt, album.endAt);

  return (
    <>
      <header className="mb-6">
        <Link
          href="/album"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeftIcon className="size-4" />
          All albums
        </Link>
        <div className="mt-2 flex items-start justify-between gap-4">
          <h1 className="font-display text-3xl font-semibold text-balance sm:text-4xl">
            {displayTitle(album.title)}
          </h1>
          <div className="mt-0.5 flex shrink-0 gap-2 sm:mt-1.5">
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
        <DuplicatesBanner albumId={album.id} slug={slug} />
      </header>

      {status === 'Exhausted' && results.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-24 text-center">
          <MonitorMark className="h-12 w-auto text-muted-foreground" />
          <p className="font-display text-xl font-semibold">
            Nothing here yet!
          </p>
          <p className="text-muted-foreground">
            Upload photos and videos to get this album started.
          </p>
        </div>
      )}

      <ul className="grid grid-cols-3 gap-1 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
        {results.map((item) => (
          <li key={item.id}>
            <ItemTile item={item} href={`/album/${slug}/${item.id}`} />
          </li>
        ))}
        {status === 'LoadingFirstPage' &&
          Array.from({ length: 18 }, (_, i) => (
            <li
              key={i}
              aria-hidden
              className="aspect-square animate-pulse bg-card"
            />
          ))}
      </ul>

      <LoadMoreSentinel
        active={status === 'CanLoadMore'}
        onVisible={() => loadMore(PAGE_SIZE)}
      />
      {status === 'LoadingMore' && (
        <div className="flex justify-center py-8">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      )}
    </>
  );
}

/** A way into the album's duplicates, while it has any. */
function DuplicatesBanner({
  albumId,
  slug,
}: {
  albumId: Id<'albumAlbums'>;
  slug: string;
}) {
  const duplicates = useQuery(api.album.duplicates.count, { albumId });
  if (!duplicates || duplicates.count === 0) return null;
  const count = `${duplicates.count}${duplicates.more ? '+' : ''}`;
  return (
    <Link
      href={duplicatesHref(slug)}
      className="mt-4 flex items-center gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-sm transition-colors hover:border-primary/50 hover:text-primary"
    >
      <CopyIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        {count}{' '}
        {duplicates.count === 1 && !duplicates.more ? 'file was' : 'files were'}{' '}
        uploaded again and hidden as duplicates
      </span>
      <span className="flex shrink-0 items-center font-medium">
        Review
        <ChevronRightIcon className="size-4" />
      </span>
    </Link>
  );
}

/** A square thumbnail; anything that moves plays its loop while it's hovered. */
function ItemTile({ item, href }: { item: Item; href: string }) {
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
      <span className="pointer-events-none absolute inset-0 bg-primary/0 transition-colors group-hover:bg-primary/10" />
      {item.kind === 'video' && (
        <span className="absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-md bg-background/75 px-1.5 py-0.5 text-xs font-semibold tabular-nums backdrop-blur-sm">
          <PlayIcon className="size-3 fill-current" />
          {item.durationMs !== null && formatDuration(item.durationMs)}
        </span>
      )}
      {item.isLivePhoto && <LiveBadge className="absolute top-1.5 left-1.5" />}
    </Link>
  );
}

export function LiveBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'rounded-md bg-background/75 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider text-primary backdrop-blur-sm',
        className,
      )}
    >
      LIVE
    </span>
  );
}
