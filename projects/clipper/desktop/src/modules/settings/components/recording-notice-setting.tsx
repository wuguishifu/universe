import { useId } from 'react';

import { Switch } from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import { selectSettings, setNoticeEnabled } from '../store/settings-slice';

/** Whether a notice shows over a game once it's started recording (src-tauri/src/notice.rs). */
export function RecordingNotice() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { notice } = useAppSelector(selectSettings);
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">While playing</h2>
      </div>
      <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            Show a notice when recording starts
          </label>
          <p className="text-muted-foreground text-sm">
            A few seconds after Clipper starts recording a game, a notice with
            the game&apos;s name and the save shortcut shows in the top-right
            corner of its screen for a moment. It isn&apos;t in your clips, and
            it doesn&apos;t show over games running in exclusive fullscreen.
          </p>
        </div>
        <Switch
          id={id}
          className="mt-0.5"
          checked={notice.enabled}
          onCheckedChange={(on) => dispatch(setNoticeEnabled(on))}
        />
      </div>
    </section>
  );
}
