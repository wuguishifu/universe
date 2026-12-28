import { useId } from 'react';

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import {
  type NoticeCorner,
  selectSettings,
  setNoticeCorner,
  setNoticeEnabled,
} from '../store/settings-slice';

const cornerOptions: { value: NoticeCorner; label: string }[] = [
  { value: 'topLeft', label: 'Top left' },
  { value: 'topRight', label: 'Top right' },
  { value: 'bottomLeft', label: 'Bottom left' },
  { value: 'bottomRight', label: 'Bottom right' },
];

/**
 * Whether a notice shows over a game once it's started recording, and in which corner
 * (src-tauri/src/notice.rs).
 */
export function RecordingNotice() {
  const id = useId();
  const cornerId = useId();
  const dispatch = useAppDispatch();
  const { notice } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            Show a notice when recording starts
          </label>
          <p className="text-muted-foreground text-sm">
            A few seconds after Clipper starts recording a game, a notice with
            the game&apos;s name and the save shortcut shows in a corner of its
            screen for a moment. It isn&apos;t in your clips, and it
            doesn&apos;t show over games running in exclusive fullscreen.
          </p>
        </div>
        <Switch
          id={id}
          className="mt-0.5"
          checked={notice.enabled}
          onCheckedChange={(on) => dispatch(setNoticeEnabled(on))}
        />
      </div>
      <div className="flex items-center gap-4">
        <label
          htmlFor={cornerId}
          className="min-w-0 flex-1 text-sm font-medium"
        >
          Notice position
        </label>
        <Select
          value={notice.corner}
          disabled={!notice.enabled}
          onValueChange={(v) => {
            const option = cornerOptions.find((o) => o.value === v);
            if (option) dispatch(setNoticeCorner(option.value));
          }}
        >
          <SelectTrigger id={cornerId} className="w-52 shrink-0" size="default">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {cornerOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
