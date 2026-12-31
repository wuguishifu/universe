'use client';

import { cn } from 'cn';
import { CheckIcon, Trash2Icon } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useRef } from 'react';

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@libs/web-ui';
import type { Suggestion } from '@projects/clipper-contracts';

import {
  type CutRange,
  formatCutRange,
  formatTimecode,
  type Handle,
  suggestionRange,
  type TimelineCut,
} from './view';

/**
 * The original from end to end: the cut's range, with a handle at each end to drag (or focus, by
 * clicking or Tab, and nudge with ←/→: a frame, or a second with Shift), the cuts already made of
 * it as bands (a check on the ones that were kept), auto detect's suggestions as bands that pick
 * their moment, and the playhead. Pressing anywhere else, a cut's band included, seeks there. Any
 * press takes focus from a field outside it, so the editor's keys work again. A cut's band is
 * deleted from its menu (a right-click, or the menu key or Delete while it's focused), which
 * `onDeleteCut` asks about before anything's deleted.
 */
export function Timeline({
  durationSec,
  range,
  currentSec,
  cuts,
  cutLabel = "Clipper's cut",
  onDeleteCut,
  suggestions = [],
  onPickSuggestion,
  frameSec,
  onMoveHandle,
  onNudgeHandle,
  onSeek,
}: {
  durationSec: number;
  range: CutRange;
  currentSec: number;
  cuts: TimelineCut[];
  /** What a cut's band is called in its tooltip and menu. */
  cutLabel?: string;
  /** Asks to delete a cut; without it, the bands have no menu. */
  onDeleteCut?: (cut: TimelineCut) => void;
  suggestions?: Suggestion[];
  onPickSuggestion?: (index: number) => void;
  /** How long a frame of the original lasts, for ←/→. */
  frameSec: number;
  onMoveHandle: (handle: Handle, toSec: number) => void;
  onNudgeHandle: (handle: Handle, deltaSec: number) => void;
  onSeek: (toSec: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const at = (sec: number) =>
    `${durationSec > 0 ? (Math.min(Math.max(sec, 0), durationSec) / durationSec) * 100 : 0}%`;
  const secAt = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return ((clientX - rect.left) / rect.width) * durationSec;
  };

  // `drag` prevents the press's default, which stops the browser from moving focus itself. So this
  // blurs whatever's focused outside the timeline (the title, say), or the editor's keys would
  // still type there. A handle that was just focused is inside it, and keeps focus.
  const leaveField = () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !track.current?.contains(focused)) {
      focused.blur();
    }
  };

  // A press keeps hold of the pointer, so a drag carries on past the track's ends.
  const drag = (
    event: PointerEvent<HTMLElement>,
    to: (sec: number) => void,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    leaveField();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    to(secAt(event.clientX));
    const move = (e: globalThis.PointerEvent) => to(secAt(e.clientX));
    const end = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };

  const handleProps = (handle: Handle) => {
    const sec = handle === 'start' ? range.startSec : range.endSec;
    return {
      role: 'slider',
      tabIndex: 0,
      'aria-label': handle === 'start' ? 'Start of the cut' : 'End of the cut',
      'aria-valuemin': 0,
      'aria-valuemax': durationSec,
      'aria-valuenow': sec,
      'aria-valuetext': formatTimecode(sec),
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        event.stopPropagation();
        event.currentTarget.focus();
        drag(event, (toSec) => onMoveHandle(handle, toSec));
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const step = event.shiftKey ? 1 : frameSec;
        onNudgeHandle(handle, event.key === 'ArrowLeft' ? -step : step);
      },
    } as const;
  };

  return (
    <div className="flex flex-col gap-1.5 select-none">
      <div
        ref={track}
        className="relative h-16 cursor-pointer touch-none overflow-visible rounded-md bg-muted"
        onPointerDown={(event) => {
          // A cut's menu is drawn outside the track, but React bubbles its presses here, and
          // capturing the pointer would take the click from the menu's item.
          const { currentTarget, target } = event;
          if (!(target instanceof Node && currentTarget.contains(target))) {
            return;
          }
          drag(event, onSeek);
        }}
      >
        {/* What's left out of the cut, dimmed. */}
        <div
          className="absolute inset-y-0 left-0 rounded-l-md bg-black/50"
          style={{ width: at(range.startSec) }}
        />
        <div
          className="absolute inset-y-0 right-0 rounded-r-md bg-black/50"
          style={{ left: at(range.endSec) }}
        />
        <div
          className="pointer-events-none absolute inset-y-0 border-y-2 border-primary"
          style={{
            left: at(range.startSec),
            right: `calc(100% - ${at(range.endSec)})`,
          }}
        />
        {cuts.map((cut) => {
          const label = cut.kept ? `${cutLabel} (kept)` : cutLabel;
          const band = (
            <button
              key={cut.id}
              type="button"
              // Taller than the band it draws, to be easier to right-click.
              className="group absolute bottom-0.5 flex h-4 cursor-pointer items-end rounded-sm pb-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              style={{
                left: at(cut.startSec),
                width: `calc(${at(cut.endSec)} - ${at(cut.startSec)})`,
              }}
              title={`${label}: ${cut.title} (${formatCutRange(cut)})${onDeleteCut ? '. Right-click to delete it.' : ''}`}
              aria-label={`${label}: ${cut.title}, ${formatCutRange(cut)}`}
              // A press goes on to the track, which seeks; a click does nothing else.
              onKeyDown={(event) => {
                if (
                  onDeleteCut &&
                  (event.key === 'Delete' || event.key === 'Backspace')
                ) {
                  event.preventDefault();
                  onDeleteCut(cut);
                }
              }}
            >
              <span className="h-2 w-full rounded-sm bg-amber-400/70 group-hover:bg-amber-300 group-data-[state=open]:bg-amber-300" />
              {/* Wider than a short cut's band, so presses on it go to what's under it. */}
              {cut.kept && (
                <span className="pointer-events-none absolute bottom-px left-1/2 z-1 flex size-3.5 -translate-x-1/2 items-center justify-center rounded-full bg-amber-300 text-black ring-1 ring-black/60">
                  <CheckIcon className="size-2.5" strokeWidth={4} aria-hidden />
                </span>
              )}
            </button>
          );
          if (!onDeleteCut) return band;
          return (
            <ContextMenu key={cut.id}>
              <ContextMenuTrigger asChild>{band}</ContextMenuTrigger>
              <ContextMenuContent className="max-w-72">
                <ContextMenuLabel className="flex flex-col gap-0.5">
                  <span className="truncate">{cut.title}</span>
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {formatCutRange(cut)}
                    {cut.kept && ' · Kept'}
                  </span>
                </ContextMenuLabel>
                <ContextMenuSeparator />
                <ContextMenuItem
                  variant="destructive"
                  onSelect={() => onDeleteCut(cut)}
                >
                  <Trash2Icon />
                  Delete cut
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
        {suggestions.map((suggestion, index) => {
          // Drawn as the range picking it sets, which a too-short or overlong one isn't.
          const band = suggestionRange(suggestion, durationSec);
          return (
            <button
              key={`${suggestion.startSec}-${suggestion.endSec}-${index}`}
              type="button"
              className="absolute top-1.5 z-10 h-3 cursor-pointer rounded-sm bg-sky-400/80 outline-none hover:bg-sky-300 focus-visible:ring-3 focus-visible:ring-ring/60"
              style={{
                left: at(band.startSec),
                width: `calc(${at(band.endSec)} - ${at(band.startSec)})`,
              }}
              title={`Suggested: ${suggestion.title}`}
              aria-label={`Use the suggested moment: ${suggestion.title}`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onPickSuggestion?.(index)}
            />
          );
        })}
        <div
          className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-white shadow"
          style={{ left: at(currentSec) }}
        />
        <div
          {...handleProps('start')}
          className={cn(handleClass, '-translate-x-full rounded-l-md')}
          style={{ left: at(range.startSec) }}
        />
        <div
          {...handleProps('end')}
          className={cn(handleClass, 'rounded-r-md')}
          style={{ left: at(range.endSec) }}
        />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>0:00.00</span>
        <span>{formatTimecode(durationSec)}</span>
      </div>
    </div>
  );
}

const handleClass =
  'absolute inset-y-0 z-20 w-3 cursor-ew-resize bg-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/60 focus:ring-3 focus:ring-ring/60';
