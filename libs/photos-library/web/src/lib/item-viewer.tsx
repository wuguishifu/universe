'use client';

import { cn } from 'cn';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  XIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { preload } from 'react-dom';

import {
  formatBytes,
  formatTakenAt,
  useAlbumItem,
} from '@libs/photos-library-client';
import type { AlbumItem } from '@libs/photos-library-contracts';
import { Button, buttonVariants, Spinner } from '@libs/web-ui';

import { useWatchAlbum } from './album-live';
import { LiveBadge } from './item-grid';
import { albumHref, itemHref } from './paths';
import { usePhotosLibrary } from './photos-library-context';
import { rememberVolume } from './video-volume';

const SWIPE_PX = 50;

/** An album's item, full screen (see `ItemLightbox`). */
export function ItemViewer({
  slug,
  itemId,
  mode,
}: {
  slug: string;
  itemId: string;
  mode: 'modal' | 'page';
}) {
  const { basePath } = usePhotosLibrary();
  const { data: item, error } = useAlbumItem(itemId, slug);
  // As a page there's no grid watching the album (as a modal, this is the same album).
  useWatchAlbum(mode === 'page' ? (item?.albumId ?? undefined) : undefined);

  // album/error.tsx offers to try again.
  if (error) throw error;
  return (
    <ItemLightbox
      item={item}
      mode={mode}
      back={{
        href: albumHref(basePath, slug, item?.page),
        label: 'Back to the album',
      }}
      hrefFor={(id) => itemHref(basePath, slug, id)}
    />
  );
}

/**
 * One item, full screen, always dark, on the app's `--album-viewer-background`. As a modal (opened
 * from a grid) closing goes back in history, to the grid as it was; as a page (a direct link) it
 * links to `back`, the grid's page with the item on it. Moving between items replaces the history
 * entry either way, so one Back always leaves the viewer.
 */
export function ItemLightbox({
  item,
  mode,
  back,
  hrefFor,
  children,
}: {
  /** Undefined while it loads, and null if there's none. */
  item: AlbumItem | null | undefined;
  mode: 'modal' | 'page';
  back: { href: string; label: string };
  hrefFor: (itemId: string) => string;
  /** More about the item, under its name. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const { Mark } = usePhotosLibrary();

  const latest = {
    close: () => (mode === 'modal' ? router.back() : router.push(back.href)),
    prev: () =>
      item?.prev && router.replace(hrefFor(item.prev.id), { scroll: false }),
    next: () =>
      item?.next && router.replace(hrefFor(item.next.id), { scroll: false }),
  };
  // Kept in a ref so the key listener doesn't resubscribe on every render.
  const actions = useRef(latest);
  useEffect(() => {
    actions.current = latest;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // A focused video's arrow keys seek.
      if (e.target instanceof HTMLVideoElement && e.key !== 'Escape') return;
      if (e.key === 'Escape') actions.current.close();
      else if (e.key === 'ArrowLeft') actions.current.prev();
      else if (e.key === 'ArrowRight') actions.current.next();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The grid underneath shouldn't scroll.
  useEffect(() => {
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  // Neighbors' images, so stepping through is instant.
  for (const neighbor of [item?.prev, item?.next]) {
    if (neighbor?.display) preload(neighbor.display.url, { as: 'image' });
  }

  const swipeStart = useRef<number | null>(null);

  return (
    <div
      role="dialog"
      aria-modal
      aria-label={item?.name ?? 'Photo'}
      className="dark fixed inset-0 z-50 flex flex-col bg-(--album-viewer-background) text-foreground"
    >
      <header className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
        {mode === 'modal' ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => actions.current.close()}
            aria-label="Close"
          >
            <XIcon />
          </Button>
        ) : (
          <Link
            href={back.href}
            aria-label={back.label}
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
          >
            <XIcon />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          {item && (
            <>
              <p className="truncate text-sm font-semibold">{item.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[
                  formatTakenAt(item.takenAt),
                  item.width && item.height && `${item.width} × ${item.height}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {children}
            </>
          )}
        </div>
        {item && (
          <a
            href={item.original.url}
            download={item.name}
            className={buttonVariants({ variant: 'outline' })}
          >
            <DownloadIcon />
            <span className="hidden sm:inline">Original</span>
            <span className="text-muted-foreground">
              {formatBytes(item.original.sizeBytes)}
            </span>
          </a>
        )}
      </header>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-4 sm:px-16"
        onTouchStart={(e) => {
          swipeStart.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const start = swipeStart.current;
          const end = e.changedTouches[0]?.clientX;
          swipeStart.current = null;
          if (start === null || end === undefined) return;
          if (end - start > SWIPE_PX) actions.current.prev();
          else if (start - end > SWIPE_PX) actions.current.next();
        }}
      >
        {item === undefined ? (
          <Spinner className="size-6 text-muted-foreground" />
        ) : item === null ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <Mark className="h-12 w-auto text-muted-foreground" />
            <p className="text-muted-foreground">
              This one isn&apos;t available.
            </p>
            <Link href={back.href} className="text-primary hover:underline">
              {back.label}
            </Link>
          </div>
        ) : (
          // Keyed so a new item starts fresh (no old frame while the next loads).
          <Media key={item.id} item={item} />
        )}

        {item?.prev && (
          <NavButton
            side="left"
            href={hrefFor(item.prev.id)}
            label="Previous"
          />
        )}
        {item?.next && (
          <NavButton side="right" href={hrefFor(item.next.id)} label="Next" />
        )}
      </div>
    </div>
  );
}

function NavButton({
  side,
  href,
  label,
}: {
  side: 'left' | 'right';
  href: string;
  label: string;
}) {
  const Icon = side === 'left' ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <Link
      href={href}
      replace
      scroll={false}
      aria-label={label}
      className={cn(
        'absolute top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full bg-card/70 text-foreground backdrop-blur transition-colors hover:bg-primary hover:text-primary-foreground sm:flex',
        side === 'left' ? 'left-3' : 'right-3',
      )}
    >
      <Icon className="size-6" />
    </Link>
  );
}

/**
 * A video plays its 1080p preview, at the volume the last one was left at. A photo shows its
 * thumbnail, scaled up, until the display image has loaded over it; a Live Photo plays its motion
 * while it's hovered or its badge is held (by pointer, or Space/Enter). A photo's box is the
 * photo's own shape, fit to the space, so hovering means hovering the photo and the badge sits on
 * its corner.
 */
function Media({ item }: { item: AlbumItem }) {
  // Tracked apart, so letting go of the badge doesn't stop motion the hover started.
  const [hovering, setHovering] = useState(false);
  const [held, setHeld] = useState(false);
  // A Live Photo's full-size motion, or its grid loop if it hasn't been made yet.
  const motion = item.preview ?? item.hover;

  if (item.kind === 'video' && item.preview) {
    return (
      <video
        ref={rememberVolume}
        src={item.preview.url}
        poster={item.display?.url}
        controls
        autoPlay
        playsInline
        className="max-h-full max-w-full rounded-sm"
      />
    );
  }

  const width = item.width ?? item.display?.width;
  const height = item.height ?? item.display?.height;
  const fitted = width && height ? { width, height } : null;

  return (
    <div className="flex size-full items-center justify-center [container-type:size]">
      <div
        className={cn('relative', !fitted && 'size-full')}
        style={
          fitted
            ? {
                aspectRatio: `${fitted.width} / ${fitted.height}`,
                // As wide as fits: the space's width, or its height at the photo's shape.
                width: `min(100cqw, 100cqh * ${fitted.width / fitted.height})`,
              }
            : undefined
        }
        onPointerEnter={(e) => e.pointerType === 'mouse' && setHovering(true)}
        onPointerLeave={() => setHovering(false)}
      >
        {item.thumb && (
          <img
            src={item.thumb.url}
            alt=""
            aria-hidden
            className="absolute inset-0 size-full object-contain"
          />
        )}
        {item.display && (
          <img
            src={item.display.url}
            alt={item.name}
            className="absolute inset-0 size-full object-contain"
          />
        )}
        {item.isLivePhoto && motion && (
          <>
            {(hovering || held) && <MotionVideo src={motion.url} />}
            <button
              type="button"
              aria-label="Play Live Photo"
              onPointerDown={() => setHeld(true)}
              onPointerUp={() => setHeld(false)}
              onPointerCancel={() => setHeld(false)}
              onKeyDown={(e) => {
                if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                  e.preventDefault();
                  setHeld(true);
                }
              }}
              onKeyUp={(e) => {
                if (e.key === ' ' || e.key === 'Enter') setHeld(false);
              }}
              onBlur={() => setHeld(false)}
              className="absolute top-2 left-2"
            >
              <LiveBadge className="block px-2 py-1 text-xs" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A Live Photo's motion, fading in once it's actually playing (fresh each time it's shown), with a
 * spinner over the still until then. The spinner waits a moment first, so motion that's already
 * cached doesn't flash it.
 */
function MotionVideo({ src }: { src: string }) {
  const [state, setState] = useState<'loading' | 'playing' | 'failed'>(
    'loading',
  );
  return (
    <>
      <video
        src={src}
        autoPlay
        muted
        loop
        playsInline
        onPlaying={() => setState('playing')}
        onError={() => setState('failed')}
        className={cn(
          'absolute inset-0 size-full object-contain transition-opacity',
          state === 'playing' ? 'opacity-100' : 'opacity-0',
        )}
      />
      {state === 'loading' && (
        <div className="pointer-events-none absolute inset-0 flex animate-in items-center justify-center delay-200 fade-in fill-mode-backwards">
          <span className="rounded-full bg-background/75 p-2.5 backdrop-blur-sm">
            <Spinner className="size-6" />
          </span>
        </div>
      )}
    </>
  );
}
