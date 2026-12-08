import { useId } from 'react';

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import { selectSettings, setMaxHeight } from '../store/settings-slice';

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
        <p className="text-muted-foreground text-sm">
          Changing these starts the recording over, so a clip saved right after
          holds only what's been recorded since.
        </p>
      </div>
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
          Resolution
        </label>
        <p className="text-muted-foreground text-sm">
          A larger window is scaled down to this, keeping its shape; a smaller
          one is recorded as it is. Lower resolutions make smaller clips.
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
