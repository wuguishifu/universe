import { useId, useRef, useState } from 'react';

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
} from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import {
  CLIP_TICKS,
  formatClipSeconds,
  MAX_CLIP_SECONDS,
  MIN_CLIP_SECONDS,
  snapClipSeconds,
} from '../lib/clip-duration';
import {
  selectSettings,
  setClipSeconds,
  setMaxHeight,
} from '../store/settings-slice';

/** The option for the window's own size. Not '': Radix's Select doesn't allow empty values. */
const NATIVE = 'native';

const resolutions: { value: string; label: string }[] = [
  { value: NATIVE, label: "The window's own size" },
  { value: '1440', label: '1440p' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
];

/** How clips' video is recorded. */
export function VideoSettings() {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Video</h2>
      </div>
      <ClipDuration />
      <Resolution />
    </section>
  );
}

function Resolution() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { video } = useAppSelector(selectSettings);
  const value = video.maxHeight === null ? NATIVE : String(video.maxHeight);
  // A height saved that's no longer offered still shows, rather than an empty picker.
  const options = resolutions.some((r) => r.value === value)
    ? resolutions
    : [...resolutions, { value, label: `${value}p` }];

  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Max output resolution
        </label>
        <p className="text-muted-foreground text-sm">
          The maximum output resolution. Anything higher than this will be
          scaled down. Changing it restarts the replay buffer.
        </p>
      </div>
      <Select
        value={value}
        onValueChange={(v) =>
          dispatch(setMaxHeight(v === NATIVE ? null : Number(v)))
        }
      >
        <SelectTrigger id={id} className="w-52 shrink-0" size="default">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

/** The slider thumb's width (Slider's `size-3`), for lining the ticks up with it. */
const THUMB_PX = 12;

/**
 * Where on the track the thumb's centre is at `seconds`: Radix keeps the thumb inside the track,
 * so it's moved in by up to half its width at either end.
 */
function tickLeft(seconds: number) {
  const fraction =
    (seconds - MIN_CLIP_SECONDS) / (MAX_CLIP_SECONDS - MIN_CLIP_SECONDS);
  return `calc(${fraction * 100}% + ${THUMB_PX / 2 - fraction * THUMB_PX}px)`;
}

function ClipDuration() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { video } = useAppSelector(selectSettings);
  // While dragging, only shown: saved when let go, so passing over a shorter length on the way
  // doesn't drop what's buffered.
  const [dragging, setDragging] = useState<number | null>(null);
  const value = dragging ?? video.clipSeconds;
  // Only a drag snaps to the ticks. Arrow keys step a second at a time from where the value is,
  // and a step snapped back to the tick it left would never get away from it.
  const byPointer = useRef(false);
  // A pointer that hasn't moved the value off the saved one (a click on the thumb) leaves it as
  // it is, so a length set off a tick with the keys isn't snapped by touching it.
  const snapped = (seconds: number) =>
    byPointer.current && seconds !== video.clipSeconds
      ? snapClipSeconds(seconds)
      : seconds;

  return (
    <div className="bg-card flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p id={id} className="text-sm font-medium">
            Clip length
          </p>
          <p className="text-muted-foreground text-sm">
            How far back a saved clip goes. Applies right away: a shorter clip
            drops older footage now, a longer one fills up as it records.
          </p>
        </div>
        <span className="shrink-0 text-sm font-medium tabular-nums">
          {formatClipSeconds(value)}
        </span>
      </div>
      <div className="px-1 pb-5">
        <Slider
          aria-labelledby={id}
          aria-valuetext={formatClipSeconds(value)}
          min={MIN_CLIP_SECONDS}
          max={MAX_CLIP_SECONDS}
          step={1}
          value={[value]}
          onPointerDown={() => {
            byPointer.current = true;
          }}
          onKeyDown={() => {
            byPointer.current = false;
          }}
          // One thumb, so one value.
          onValueChange={([seconds = value]) => setDragging(snapped(seconds))}
          onValueCommit={([seconds = value]) => {
            dispatch(setClipSeconds(snapped(seconds)));
            setDragging(null);
          }}
        />
        <div className="relative" aria-hidden>
          {CLIP_TICKS.map((tick) => (
            <div
              key={tick}
              className="absolute top-1.5 flex -translate-x-1/2 flex-col items-center gap-0.5"
              style={{ left: tickLeft(tick) }}
            >
              <span className="bg-muted-foreground/60 h-1.5 w-px" />
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatClipSeconds(tick)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
