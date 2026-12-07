'use client';

import { cn } from 'cn';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { FilmIcon, LockIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import {
  Button,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';

import { formatDuration, formatRecordedDate } from '../share/site';
import { useSigningWindow } from '../signing/use-signing-window';

import {
  type LibraryView,
  libraryHref,
  pageLinks,
  parseLibraryView,
} from './pages';

type Library = FunctionReturnType<typeof api.clipper.library.page>;
type Filters = FunctionReturnType<typeof api.clipper.library.filters>;
type Cut = Library['cuts'][number];

/**
 * The user's clips, a page at a time (`?page=`), by recording time (`?sort=oldest`, or newest
 * first), of one game (`?game=`) and/or category (`?category=`) or all of them.
 */
export function ClipGrid() {
  const signingWindow = useSigningWindow();
  const searchParams = useSearchParams();
  const view = parseLibraryView(searchParams);
  const { page, game, category, order } = view;
  const pathname = usePathname();
  const router = useRouter();
  const result = useQuery(api.clipper.library.page, {
    page,
    signingWindow,
    game,
    category,
    order,
  });
  const filtersResult = useQuery(api.clipper.library.filters, {
    game,
    category,
  });

  // Keep showing the last page (and filters) while the next one, or a new signing window's, loads,
  // rather than going back to skeletons.
  const [library, setLibrary] = useState(result);
  if (result !== undefined && result !== library) setLibrary(result);
  const [filters, setFilters] = useState(filtersResult);
  if (filtersResult !== undefined && filtersResult !== filters) {
    setFilters(filtersResult);
  }

  // A page past the end (cuts were replaced, or an old link) goes to the last one.
  const lastPage = result?.pageCount ?? 0;
  const lastPageHref = libraryHref(pathname, { ...view, page: lastPage });
  useEffect(() => {
    if (lastPage > 0 && page > lastPage) router.replace(lastPageHref);
  }, [page, lastPage, lastPageHref, router]);

  if (library === undefined) return <ClipGridSkeleton />;

  const filtered = game !== undefined || category !== undefined;
  const navigate = (href: string) => {
    router.push(href);
    window.scrollTo({ top: 0 });
  };
  // A new filter or order starts from the first page.
  const show = (change: Partial<LibraryView>) =>
    navigate(libraryHref(pathname, { ...view, ...change, page: 1 }));

  if (library.total === 0 && !filtered) {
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
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold">Your clips</h1>
        <span className="text-sm text-muted-foreground tabular-nums">
          {library.total.toLocaleString()}{' '}
          {library.total === 1 ? 'clip' : 'clips'}
        </span>
      </div>
      <LibraryToolbar view={view} filters={filters} onChange={show} />
      <div
        className={cn(
          'transition-opacity',
          result === undefined && 'opacity-60',
        )}
        aria-busy={result === undefined}
      >
        {library.total === 0 ? (
          <Empty className="min-h-[40svh]">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FilmIcon />
              </EmptyMedia>
              <EmptyTitle>No clips match</EmptyTitle>
              <EmptyDescription>
                None of your clips are in this game and category.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => show({ game: undefined, category: undefined })}
              >
                Show all clips
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Grid>
            {library.cuts.map((cut) => (
              <ClipCard key={cut.cutId} cut={cut} />
            ))}
          </Grid>
        )}
      </div>
      {library.pageCount > 1 && (
        <LibraryPagination
          page={Math.min(page, library.pageCount)}
          pageCount={library.pageCount}
          hrefFor={(target) => libraryHref(pathname, { ...view, page: target })}
          onNavigate={navigate}
        />
      )}
    </div>
  );
}

/** What shows until the first page has loaded. */
export function ClipGridSkeleton() {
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

/** Radix's Select can't hold an empty value, so "all" is this instead. */
const ALL = '__all__';

/** Pickers for the game, the category and the order the library shows. */
function LibraryToolbar({
  view,
  filters,
  onChange,
}: {
  view: LibraryView;
  filters: Filters | undefined;
  onChange: (change: Partial<LibraryView>) => void;
}) {
  // A game or category from an old link that the user no longer has cuts of stays listed, so the
  // picker can show it.
  const games = [...(filters?.games ?? [])];
  if (view.game !== undefined && !games.some((g) => g.game === view.game)) {
    games.push({ game: view.game, count: 0 });
  }
  const categories = [...(filters?.categories ?? [])];
  if (
    view.category !== undefined &&
    !categories.some((c) => c.category === view.category)
  ) {
    categories.push({ category: view.category, count: 0 });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={view.game ?? ALL}
        onValueChange={(value) =>
          onChange({ game: value === ALL ? undefined : value })
        }
      >
        <SelectTrigger aria-label="Game" className="max-w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All games</SelectItem>
          {games.map(({ game, count }) => (
            <SelectItem key={game} value={game}>
              {game}
              <FacetCount count={count} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={view.category ?? ALL}
        onValueChange={(value) =>
          onChange({ category: value === ALL ? undefined : value })
        }
      >
        <SelectTrigger aria-label="Category">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All categories</SelectItem>
          {categories.map(({ category, count }) => (
            <SelectItem key={category} value={category}>
              <span className="capitalize">{category}</span>
              <FacetCount count={count} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={view.order}
        onValueChange={(value) =>
          onChange({ order: value === 'asc' ? 'asc' : 'desc' })
        }
      >
        <SelectTrigger aria-label="Order" className="sm:ml-auto">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="desc">Newest first</SelectItem>
          <SelectItem value="asc">Oldest first</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/** How many clips an option has, within the other filter. Hidden in the closed picker. */
function FacetCount({ count }: { count: number }) {
  return (
    <span className="text-muted-foreground tabular-nums [[data-slot=select-value]_&]:hidden">
      {count.toLocaleString()}
    </span>
  );
}

function LibraryPagination({
  page,
  pageCount,
  hrefFor,
  onNavigate,
}: {
  page: number;
  pageCount: number;
  hrefFor: (page: number) => string;
  onNavigate: (href: string) => void;
}) {
  // Real links, so a page can be opened in a new tab, but navigated client-side like next/link.
  const linkTo = (target: number) => {
    const href = hrefFor(target);
    return {
      href,
      onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        onNavigate(href);
      },
    };
  };
  const disabled = 'pointer-events-none opacity-50';

  return (
    <Pagination>
      <PaginationContent>
        <PaginationItem>
          {page > 1 ? (
            <PaginationPrevious {...linkTo(page - 1)} />
          ) : (
            <PaginationPrevious aria-disabled className={disabled} />
          )}
        </PaginationItem>
        {pageLinks(page, pageCount).map((link, i) => (
          <PaginationItem key={link === 'ellipsis' ? `ellipsis-${i}` : link}>
            {link === 'ellipsis' ? (
              <PaginationEllipsis />
            ) : (
              <PaginationLink
                {...linkTo(link)}
                isActive={link === page}
                className="tabular-nums"
              >
                {link}
              </PaginationLink>
            )}
          </PaginationItem>
        ))}
        <PaginationItem>
          {page < pageCount ? (
            <PaginationNext {...linkTo(page + 1)} />
          ) : (
            <PaginationNext aria-disabled className={disabled} />
          )}
        </PaginationItem>
      </PaginationContent>
    </Pagination>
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
