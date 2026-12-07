'use client';

import { usePaginatedQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { FilmIcon, LockIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { formatDuration, formatRecordedDate } from '../share/site';
import { useSigningWindow } from '../signing/use-signing-window';

type Cut = FunctionReturnType<typeof api.clipper.library.list>['page'][number];

const PAGE_SIZE = 48;

/** The user's clips, newest recording first, loading more as the end comes into view. */
export function ClipGrid() {
  const signingWindow = useSigningWindow();
  const { results, status, loadMore } = usePaginatedQuery(
    api.clipper.library.list,
    { signingWindow },
    { initialNumItems: PAGE_SIZE },
  );

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || status !== 'CanLoadMore') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) loadMore(PAGE_SIZE);
      },
      { rootMargin: '600px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [status, loadMore]);

  if (status === 'LoadingFirstPage') {
    return (
      <Grid>
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="aspect-video w-full rounded-lg" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </Grid>
    );
  }

  if (results.length === 0) {
    return (
      <Empty className="min-h-[60svh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FilmIcon />
          </EmptyMedia>
          <EmptyTitle>No clips yet</EmptyTitle>
          <EmptyDescription>
            Clips Clipper cuts from your recordings show up here.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">Your clips</h1>
      <Grid>
        {results.map((cut) => (
          <ClipCard key={cut.cutId} cut={cut} />
        ))}
      </Grid>
      <div ref={sentinel} className="flex justify-center py-4">
        {status === 'LoadingMore' && <Spinner />}
      </div>
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
      {children}
    </div>
  );
}

function ClipCard({ cut }: { cut: Cut }) {
  const recorded = cut.recordedAt && formatRecordedDate(cut.recordedAt);
  return (
    <Link
      href={`/clips/${encodeURIComponent(cut.cutId)}`}
      className="group flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="relative aspect-video overflow-hidden rounded-lg bg-muted">
        <Thumbnail src={cut.thumbnailUrl} />
        {cut.visibility === 'private' && (
          <span
            className="absolute top-2 left-2 rounded-md bg-black/70 p-1 text-white"
            title="Private"
          >
            <LockIcon className="size-3.5" aria-label="Private" />
          </span>
        )}
        {cut.durationSec !== null && (
          <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white tabular-nums">
            {formatDuration(cut.durationSec)}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium group-hover:underline">
          {cut.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {[cut.game, recorded].filter(Boolean).join(' · ')}
        </span>
      </div>
    </Link>
  );
}

/**
 * A cut's thumbnail, or a placeholder where it hasn't been made yet (cuts from before the pipeline
 * made them have one only once their files are uploaded).
 */
function Thumbnail({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  // The signed URL changes each window. Once one has loaded, keep it so the image doesn't reload;
  // until then, use the newest, since a lazy image can sit off-screen past its window.
  const [loaded, setLoaded] = useState<string>();
  if (failed) {
    return (
      <div className="flex size-full items-center justify-center text-muted-foreground">
        <FilmIcon className="size-8" />
      </div>
    );
  }
  return (
    // A plain <img>: next/image would fetch the signed S3 URLs and cache them through the app.
    <img
      src={loaded ?? src}
      alt=""
      loading="lazy"
      onLoad={() => setLoaded((current) => current ?? src)}
      onError={() => setFailed(true)}
      className="size-full object-cover transition-transform group-hover:scale-[1.02]"
    />
  );
}
