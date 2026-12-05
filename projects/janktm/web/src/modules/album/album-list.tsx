'use client';

import { cn } from 'cn';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { MonitorMark } from '../brand/logo';

import { displayTitle, formatCount, formatDateRange } from './format';
import { useSigningWindow } from './use-signing-window';

type Album = FunctionReturnType<typeof api.album.albums.list>[number];

/** How many thumbnails a card flips through while it's hovered. */
const PREVIEW_COUNT = 8;
const PREVIEW_INTERVAL_MS = 650;

export function AlbumList() {
  const signingWindow = useSigningWindow();
  const albums = useQuery(api.album.albums.list, { signingWindow });

  if (albums === undefined) {
    return <AlbumGrid>{skeletons(8)}</AlbumGrid>;
  }
  if (albums.length === 0) {
    return (
      <Empty className="py-24">
        <EmptyHeader>
          <EmptyMedia>
            <MonitorMark className="h-12 w-auto text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle className="font-display text-xl font-semibold">
            No albums yet
          </EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="space-y-12">
      {byYear(albums).map(([year, yearAlbums]) => (
        <section key={year} aria-labelledby={`year-${year}`}>
          <h2
            id={`year-${year}`}
            className="mb-4 font-display text-3xl font-semibold text-primary"
          >
            {year}
          </h2>
          <AlbumGrid>
            {yearAlbums.map((album) => (
              <li key={album.id}>
                <AlbumCard album={album} signingWindow={signingWindow} />
              </li>
            ))}
          </AlbumGrid>
        </section>
      ))}
    </div>
  );
}

function AlbumGrid({ children }: { children: React.ReactNode }) {
  return (
    <ul className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {children}
    </ul>
  );
}

/**
 * Hovering (with a mouse) loads the album's first few thumbnails and flips through them over the
 * cover. They stay loaded after, so a second hover starts straight away.
 */
function AlbumCard({
  album,
  signingWindow,
}: {
  album: Album;
  signingWindow: number;
}) {
  const [hovered, setHovered] = useState(false);
  const [wantPreview, setWantPreview] = useState(false);
  const [frame, setFrame] = useState(0);

  const preview = useQuery(
    api.album.items.list,
    wantPreview
      ? {
          albumId: album.id,
          paginationOpts: { numItems: PREVIEW_COUNT, cursor: null },
          signingWindow,
        }
      : 'skip',
  );
  const frames = preview?.page.flatMap((item) => item.thumb ?? []) ?? [];
  const frameCount = frames.length;

  useEffect(() => {
    if (!hovered || frameCount < 2) return;
    const timer = setInterval(
      () => setFrame((f) => (f + 1) % frameCount),
      PREVIEW_INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, [hovered, frameCount]);

  const dates = formatDateRange(album.startAt, album.endAt);

  return (
    <Link
      href={`/album/${album.slug}`}
      className="group block rounded-xl outline-none"
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        setWantPreview(true);
        setHovered(true);
      }}
      onPointerLeave={() => {
        setHovered(false);
        setFrame(0);
      }}
    >
      <div className="relative aspect-4/3 overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow group-hover:ring-2 group-hover:ring-primary group-focus-visible:ring-3 group-focus-visible:ring-primary">
        {album.cover ? (
          <img
            src={album.cover.url}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <div className="flex size-full items-center justify-center">
            <MonitorMark className="h-1/4 w-auto text-muted-foreground/50" />
          </div>
        )}
        {frames.map((thumb, i) => (
          <img
            key={thumb.url}
            src={thumb.url}
            alt=""
            decoding="async"
            className={cn(
              'absolute inset-0 size-full object-cover transition-opacity duration-300',
              hovered && i === frame ? 'opacity-100' : 'opacity-0',
            )}
          />
        ))}
        {hovered && frameCount > 1 && (
          <div className="absolute inset-x-3 bottom-3 flex gap-1">
            {frames.map((thumb, i) => (
              <span
                key={thumb.url}
                className={cn(
                  'h-1 flex-1 rounded-full transition-colors',
                  i === frame ? 'bg-primary' : 'bg-white/35',
                )}
              />
            ))}
          </div>
        )}
      </div>
      <h3 className="mt-3 font-display text-lg leading-snug font-semibold text-balance transition-colors group-hover:text-primary">
        {displayTitle(album.title)}
      </h3>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {album.itemCount === 0
          ? 'Nothing here yet'
          : [dates, formatCount(album.itemCount, 'item')]
              .filter(Boolean)
              .join(' · ')}
      </p>
    </Link>
  );
}

/**
 * Albums arrive newest first, by `createdAt` or else when they were made, so they're grouped into
 * years by the same date.
 */
function byYear(albums: Album[]): [string, Album[]][] {
  const groups = new Map<string, Album[]>();
  for (const album of albums) {
    const year = String(
      new Date(album.createdAt ?? album.addedAt).getFullYear(),
    );
    groups.set(year, [...(groups.get(year) ?? []), album]);
  }
  return [...groups];
}

function skeletons(count: number) {
  return Array.from({ length: count }, (_, i) => (
    <li key={i} aria-hidden>
      <Skeleton className="aspect-4/3 rounded-xl bg-card" />
      <Skeleton className="mt-3 h-5 w-2/3 bg-card" />
      <Skeleton className="mt-2 h-4 w-1/3 bg-card" />
    </li>
  ));
}
