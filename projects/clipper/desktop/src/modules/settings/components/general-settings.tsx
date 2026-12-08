import { useId } from 'react';

import { Switch } from '@libs/web-ui';

import { useAppDispatch, useAppSelector } from '../../store';
import { selectSettings, setKeepWindowLoaded } from '../store/settings-slice';

/** How Clipper's window behaves. Closing it always leaves Clipper running in the tray. */
export function GeneralSettings() {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">General</h2>
        <p className="text-muted-foreground text-sm">
          Closing this window leaves Clipper recording in the tray. Quit it from
          the tray icon's menu.
        </p>
      </div>
      <KeepWindowLoaded />
    </section>
  );
}

function KeepWindowLoaded() {
  const id = useId();
  const dispatch = useAppDispatch();
  const { general } = useAppSelector(selectSettings);
  return (
    <div className="bg-card flex items-start gap-4 rounded-lg border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          Keep Clipper's window loaded when it's closed
        </label>
        <p className="text-muted-foreground text-sm">
          It opens faster and where you left off, but uses about 100 MB more
          memory while it's closed.
        </p>
      </div>
      <Switch
        id={id}
        className="mt-0.5"
        checked={general.keepWindowLoaded}
        onCheckedChange={(on) => dispatch(setKeepWindowLoaded(on))}
      />
    </div>
  );
}
