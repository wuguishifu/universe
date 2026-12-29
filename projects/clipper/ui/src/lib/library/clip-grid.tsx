'use client';

import { cn } from 'cn';
import { FilmIcon, LockIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import {
  Badge,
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
  Toggle,
} from '@libs/web-ui';
import {
  AUTO_KEEP_DAYS,
  type LibraryCut,
  type LibraryFilters,
  type LibraryPage,
  LIBRARY_SEARCH_LIMIT,
  type SearchMatch,
  type UserProfile,
} from '@projects/clipper-contracts';

import { formatDuration, formatRecordedDate } from '../../format';
import { GameIcon, useGameIcons } from '../games/game-icon';
import { LocalCutCard } from '../local/local-cut';
import { LocationBadge } from '../local/local-original-card';
import type { LocalCut } from '../providers/clipper-local-provider';
import {
  useClipperUi,
  userClipsPath,
  useViewLink,
} from '../providers/clipper-ui-provider';

import { SearchBox } from './search-box';
import { Thumbnail } from './thumbnail';
import { type LibraryView, libraryHref, pageLinks } from './view';

/**
 * A page of the signed-in user's clips, or with `user`, another user's public clips, with pickers
 * for the view (see Library and UserClips, which load them). While another view loads, `pending`
 * dims the last one.
 */
export function ClipGrid({
  view,
  library,
  filters,
  pending,
  onExpired,
  localCuts,
  localTotal,
  notice,
  user,
}: {
  view: LibraryView;
  library: LibraryPage;
  filters: LibraryFilters | null;
  pending: boolean;
  /** Called when a thumbnail fails, as its signed URL may have expired: loads the page again. */
  onExpired: () => void;
  /**
   * The cuts on the device that this view shows, listed before the uploaded ones and each marked
   * by where it is. Left out where there's no local source (clipper-web).
   */
  localCuts?: LocalCut[];
  /** How many cuts on the device match the view on any page, for the count. */
  localTotal?: number;
  /** Shown above the clips, like why the uploaded ones aren't listed. */
  notice?: ReactNode;
  /** Whose public clips these are, when they aren't the signed-in user's own library. */
  user?: UserProfile;
}) {
  const { routes, useNavigate } = useClipperUi();
  const navigate = useNavigate();
  const pathname = user ? userClipsPath(routes, user.userId) : routes.library;
  const copy = gridCopy(user);
  // A new filter, order or search starts from the first page.
  const show = (change: Partial<LibraryView>) => {
    navigate(libraryHref(pathname, { ...view, ...change, page: 1 }));
    window.scrollTo({ top: 0 });
  };
  // Typing replaces the search in history rather than adding a step for each pause.
  const search = (q: string | undefined) =>
    navigate(libraryHref(pathname, { ...view, q, page: 1 }), {
      replace: true,
    });

  const searching = view.q !== undefined;
  const filtered =
    searching ||
    view.game !== undefined ||
    view.category !== undefined ||
    view.isNew === true;
  // Nothing else narrows it, so there are none at all.
  const onlyNew =
    view.isNew === true &&
    !searching &&
    view.game === undefined &&
    view.category === undefined;
  const local = localCuts ?? [];
  // Counted the same on every page, though they're only listed on the first.
  const total = library.total + (localTotal ?? local.length);
  if (total === 0 && !filtered && !notice) {
    return (
      <Empty className="min-h-[60svh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FilmIcon />
          </EmptyMedia>
          <EmptyTitle>{copy.emptyTitle}</EmptyTitle>
          <EmptyDescription>{copy.emptyDescription}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="truncate text-xl font-semibold">{copy.heading}</h1>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {searching
            ? library.total >= LIBRARY_SEARCH_LIMIT
              ? `Best ${LIBRARY_SEARCH_LIMIT} matches`
              : `${library.total} ${library.total === 1 ? 'match' : 'matches'}`
            : `${total.toLocaleString()} ${total === 1 ? 'clip' : 'clips'}`}
        </span>
      </div>
      {notice}
      <LibraryToolbar
        view={view}
        filters={filters}
        own={user === undefined}
        onChange={show}
        onSearch={search}
      />
      <div
        className={cn('transition-opacity', pending && 'opacity-60')}
        aria-busy={pending}
      >
        {total === 0 ? (
          notice ? null : (
            <Empty className="min-h-[40svh]">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FilmIcon />
                </EmptyMedia>
                <EmptyTitle>
                  {onlyNew ? 'No new clips' : 'No clips match'}
                </EmptyTitle>
                <EmptyDescription>
                  {onlyNew
                    ? `Clips found by AI show up here for ${AUTO_KEEP_DAYS} days, until you keep or delete them.`
                    : !searching
                      ? `None of ${copy.whose} match these filters.`
                      : `None of ${copy.whose} match this search here.`}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  onClick={() =>
                    show({
                      game: undefined,
                      category: undefined,
                      q: undefined,
                      isNew: undefined,
                    })
                  }
                >
                  Show all clips
                </Button>
              </EmptyContent>
            </Empty>
          )
        ) : (
          <Grid>
            {local.map((cut) => (
              <LocalCutCard key={`local-${cut.id}`} cut={cut} />
            ))}
            {library.cuts.map((cut) => (
              <ClipCard
                key={cut.cutId}
                cut={cut}
                showLocation={localCuts !== undefined}
                onExpired={onExpired}
              />
            ))}
          </Grid>
        )}
      </div>
      {library.pageCount > 1 && (
        <LibraryPagination
          page={Math.min(view.page, library.pageCount)}
          pageCount={library.pageCount}
          hrefFor={(page) => libraryHref(pathname, { ...view, page })}
        />
      )}
    </div>
  );
}

/** What the grid says of whose clips they are. */
function gridCopy(user: UserProfile | undefined) {
  if (!user) {
    return {
      heading: 'Your clips',
      whose: 'your clips',
      emptyTitle: 'No clips yet',
      emptyDescription: 'Clips Clipper cuts from your recordings show up here.',
    };
  }
  const name = user.displayName;
  return {
    heading: name ? `${name}’s clips` : 'Public clips',
    whose: name ? `${name}’s public clips` : 'their public clips',
    emptyTitle: 'No public clips',
    emptyDescription: `None of ${name ? `${name}’s` : 'their'} clips are public yet.`,
  };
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

/**
 * The search, and pickers for the game, the category and the order the library shows. A search
 * comes best match first, so it has no order to pick. The user's own can show only what's new.
 */
function LibraryToolbar({
  view,
  filters,
  own,
  onChange,
  onSearch,
}: {
  view: LibraryView;
  filters: LibraryFilters | null;
  /** Whether it's the user's own library, not another user's public clips. */
  own: boolean;
  onChange: (change: Partial<LibraryView>) => void;
  onSearch: (q: string | undefined) => void;
}) {
  // A game from an old link that the user no longer has cuts of stays listed, so the picker can
  // show it.
  const games = [...(filters?.games ?? [])];
  if (view.game !== undefined && !games.some((g) => g.game === view.game)) {
    games.push({ game: view.game, count: 0 });
  }
  const icons = useGameIcons(games.map(({ game }) => game));
  const categories: { category: string; count: number }[] = [
    ...(filters?.categories ?? []),
  ];
  if (
    view.category !== undefined &&
    !categories.some((c) => c.category === view.category)
  ) {
    categories.push({ category: view.category, count: 0 });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox value={view.q} own={own} onSearch={onSearch} />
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
              <GameIcon src={icons.get(game)} />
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
      {own && (
        <Toggle
          variant="outline"
          pressed={view.isNew === true}
          onPressedChange={(pressed) =>
            onChange({ isNew: pressed || undefined })
          }
        >
          New
        </Toggle>
      )}
      {view.q === undefined && (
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
      )}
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

export function LibraryPagination({
  page,
  pageCount,
  hrefFor,
}: {
  page: number;
  pageCount: number;
  hrefFor: (page: number) => string;
}) {
  // Real links, so a page can be opened in a new tab, that otherwise just change the view.
  const viewLink = useViewLink();
  const linkTo = (target: number) => viewLink(hrefFor(target));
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

export function Grid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
      {children}
    </div>
  );
}

/** How a search result's match reads on its card. */
const MATCHES = {
  strong: { label: 'Strong match', variant: 'default' },
  good: { label: 'Good match', variant: 'secondary' },
  possible: { label: 'Possible match', variant: 'outline' },
} as const satisfies Record<SearchMatch, unknown>;

function ClipCard({
  cut,
  showLocation,
  onExpired,
}: {
  cut: LibraryCut;
  /** Marks it as uploaded, where it's listed with cuts on the device. */
  showLocation: boolean;
  onExpired: () => void;
}) {
  const { Link, routes } = useClipperUi();
  const recorded = cut.recordedAt && formatRecordedDate(cut.recordedAt);
  return (
    <Link
      href={routes.cut(cut.cutId)}
      className="group flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="relative aspect-video overflow-hidden rounded-lg bg-muted">
        <Thumbnail src={cut.thumbnailUrl} onExpired={onExpired} />
        {cut.visibility === 'private' && (
          <span
            className="absolute top-2 left-2 rounded-md bg-black/70 p-1 text-white"
            title="Private"
          >
            <LockIcon className="size-3.5" aria-label="Private" />
          </span>
        )}
        {cut.isNew && <Badge className="absolute top-2 right-2">New</Badge>}
        {showLocation && <LocationBadge where="cloud" corner="bottom-left" />}
        {cut.durationSec !== null && (
          <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white tabular-nums">
            {formatDuration(cut.durationSec)}
          </span>
        )}
      </div>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium group-hover:underline">
            {cut.title}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {[cut.game, recorded].filter(Boolean).join(' · ')}
          </span>
        </div>
        {cut.match && (
          <Badge variant={MATCHES[cut.match].variant}>
            {MATCHES[cut.match].label}
          </Badge>
        )}
      </div>
    </Link>
  );
}
