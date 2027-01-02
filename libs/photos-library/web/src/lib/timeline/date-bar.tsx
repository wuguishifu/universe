'use client';

import { cn } from 'cn';
import { ChevronsUpDownIcon } from 'lucide-react';
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  formatMonth,
  type Layout,
  monthAt,
  yearMarks,
} from '@libs/photos-library-client';

type Target = { at: number; month: Layout['months'][number] | undefined };

/** A pointer that moves less than this is clicking, not dragging. */
const DRAG_PX = 3;
/** How long the handle stays on a phone once scrolling stops. */
const LINGER_MS = 1500;

/**
 * Where in the list the screen is, by date, down its right side: drag it, or click a date to go
 * there. On a phone there's only the handle, while the list is scrolling.
 */
export function DateBar({
  layout,
  grid,
  covered,
  offsetOf,
  goTo,
  goToMonth,
}: {
  layout: Layout;
  grid: HTMLElement;
  /** How much of the top of the grid on screen is under something. */
  covered: number;
  /** How far down the grid the screen is. */
  offsetOf: (grid: HTMLElement) => number;
  goTo: (offset: number) => void;
  /** To the month whose heading is there. */
  goToMonth: (top: number) => void;
}) {
  const [track, setTrack] = useState<HTMLElement | null>(null);
  const offset = useSyncExternalStore(subscribe, () =>
    Math.round(offsetOf(grid)),
  );
  // Under the app's header, which the grid scrolls beneath.
  const screenHeight = useSyncExternalStore(subscribe, () =>
    Math.round(
      window.innerHeight - offsetOf(grid) - grid.getBoundingClientRect().top,
    ),
  );
  // Before the grid reaches the top, the bar starts lower with it.
  const height = screenHeight + Math.min(0, offset);
  const [scrolling, setScrolling] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      setScrolling(true);
      clearTimeout(timer);
      timer = setTimeout(() => setScrolling(false), LINGER_MS);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // It does what the browser's scrollbar does, and they'd be side by side.
  // `no-scrollbar` is from `shadcn/tailwind.css`, which `@libs/web-ui/styles.css` imports.
  useLayoutEffect(() => {
    const { classList } = document.documentElement;
    classList.add('no-scrollbar');
    return () => classList.remove('no-scrollbar');
  }, []);

  /** How far it can scroll. */
  const range = Math.max(1, layout.height - screenHeight);
  const at = clamp(offset / range);
  // A pixel more, as scrolling to a heading can stop short of it by part of one.
  const current = monthAt(layout, offset + covered + 1);

  const years = yearMarks(layout, range, height);
  /** What a click would go to, and where on the bar that is, while the pointer's over it. */
  const [hover, setHover] = useState<Target | null>(null);
  const drag = useRef<{ from: number; grip: number; moved: boolean }>(null);
  const [dragging, setDragging] = useState(false);

  const pointerAt = (event: PointerEvent) => {
    if (!track) return 0;
    const { top, height } = track.getBoundingClientRect();
    return clamp((event.clientY - top) / height);
  };
  /** A year's name is its first month, all over; the rest of the bar is by how far down it is. */
  const targetOf = (event: PointerEvent): Target => {
    const name =
      event.target instanceof Element && event.target.closest('[data-year]');
    const year = name && years.find((mark) => mark.year === name.textContent);
    if (year) return year;
    const pointer = pointerAt(event);
    return { at: pointer, month: monthAt(layout, pointer * range) };
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    const onHandle =
      event.target instanceof Element && event.target.closest('[data-handle]');
    const pointer = pointerAt(event);
    drag.current = {
      from: event.clientY,
      // The handle doesn't jump to the pointer when it's picked up off its middle.
      grip: onHandle ? at - pointer : 0,
      moved: false,
    };
    if (!onHandle) {
      const { month } = targetOf(event);
      if (month) goToMonth(month.top);
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    const pointer = pointerAt(event);
    setHover(event.pointerType === 'mouse' ? targetOf(event) : null);
    const { current: held } = drag;
    if (!held) return;
    if (!held.moved && Math.abs(event.clientY - held.from) < DRAG_PX) return;
    held.moved = true;
    setDragging(true);
    goTo(clamp(pointer + held.grip) * range);
  };
  const onPointerEnd = () => {
    drag.current = null;
    setDragging(false);
  };

  const { months } = layout;
  const onKeyDown = (event: KeyboardEvent) => {
    const index = months.findIndex(({ month }) => month === current?.month);
    const year = (month: string | undefined) => month?.slice(0, 4);
    const target = {
      ArrowUp: months[index - 1],
      ArrowDown: months[index + 1],
      PageUp: months
        .slice(0, Math.max(0, index))
        .reverse()
        .find(({ month }) => year(month) !== year(current?.month)),
      PageDown: months.find(
        ({ month }, i) => i > index && year(month) !== year(current?.month),
      ),
      Home: months[0],
      End: months.at(-1),
    }[event.key];
    if (!target) return;
    event.preventDefault();
    goToMonth(target.top);
  };

  const pointed: Target = hover && !dragging ? hover : { at, month: current };

  return (
    <div
      role="slider"
      data-date-bar
      tabIndex={0}
      aria-label="Date"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={months.length - 1}
      aria-valuenow={Math.max(
        0,
        months.findIndex(({ month }) => month === current?.month),
      )}
      aria-valuetext={current && formatMonth(current.month)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={() => setHover(null)}
      onKeyDown={onKeyDown}
      className={cn(
        'group/dates z-10 touch-none py-3 outline-none select-none',
        'max-sm:pointer-events-none max-sm:fixed max-sm:right-0 max-sm:bottom-0 max-sm:w-10',
        'max-sm:top-(--album-sticky-top,0px)',
        'sm:sticky sm:top-(--album-sticky-top,0px) sm:-mr-4 sm:w-14 sm:shrink-0 sm:cursor-pointer sm:self-start',
      )}
      style={{ height }}
    >
      <div ref={setTrack} className="relative h-full">
        {years.map(({ year, at: top }) => (
          <span
            key={year}
            data-year
            className="absolute right-4 -translate-y-1/2 text-xs text-muted-foreground tabular-nums max-sm:hidden"
            style={{ top: `${top * 100}%` }}
          >
            {year}
          </span>
        ))}

        <div
          data-handle
          className={cn(
            'absolute right-0 flex -translate-y-1/2 cursor-grab items-center justify-end transition-opacity',
            'h-12 w-10 sm:h-9 sm:w-5',
            dragging && 'cursor-grabbing',
            scrolling || dragging
              ? 'max-sm:pointer-events-auto'
              : 'max-sm:opacity-0',
          )}
          style={{ top: `${at * 100}%` }}
        >
          <span className="mr-0.5 h-7 w-1.5 rounded-full bg-primary max-sm:hidden" />
          <span className="flex h-12 w-8 items-center justify-center rounded-l-full border border-r-0 bg-card shadow-lg sm:hidden">
            <ChevronsUpDownIcon className="size-4 text-muted-foreground" />
          </span>
        </div>

        {pointed.month && (
          <span
            className={cn(
              'pointer-events-none absolute right-full mr-2 -translate-y-1/2 rounded-md bg-primary px-2.5 py-1 text-sm font-medium whitespace-nowrap text-primary-foreground shadow-lg',
              hover === null &&
                !dragging &&
                'hidden group-focus-visible/dates:block',
            )}
            style={{ top: `${pointed.at * 100}%` }}
          >
            {formatMonth(pointed.month.month)}
          </span>
        )}
      </div>
    </div>
  );
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('scroll', onChange, { passive: true });
  window.addEventListener('resize', onChange);
  return () => {
    window.removeEventListener('scroll', onChange);
    window.removeEventListener('resize', onChange);
  };
}
