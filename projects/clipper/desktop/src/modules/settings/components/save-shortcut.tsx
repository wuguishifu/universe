import { useEffect, useId, useState } from 'react';

import { Button, Kbd } from '@libs/web-ui';

import {
  selectCapture,
  statusReceived,
} from '../../capture/store/capture-slice';
import { useAppDispatch, useAppSelector } from '../../store';
import { commands } from '../../tauri/lib/commands';
import { readShortcut } from '../lib/shortcut';
import { selectSettings, setSaveShortcut } from '../store/settings-slice';

/** The shortcut that saves a clip from anywhere: click it, then press another. */
export function SaveShortcut() {
  const id = useId();
  const dispatch = useAppDispatch();
  const status = useAppSelector(selectCapture).status;
  const { general } = useAppSelector(selectSettings);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!picking) return;
    void commands.pauseSaveShortcut();
    let picked: { code: string; shortcut: string } | undefined;

    // On the window, and first: Escape would close the settings dialog, which listens on the
    // document.
    const onKeyDown = (event: KeyboardEvent) => {
      const modified = event.ctrlKey || event.altKey || event.metaKey;
      // Tab on its own moves on, which stops picking.
      if (event.code === 'Tab' && !modified) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.code === 'Escape') {
        stop();
        return;
      }
      const read = readShortcut(event);
      // A modifier pressed after the key doesn't change what was picked.
      if (read.kind === 'incomplete') return;
      picked =
        read.kind === 'valid'
          ? { code: event.code, shortcut: read.shortcut }
          : undefined;
      setError(read.kind === 'invalid' ? read.reason : undefined);
    };
    // Once it's let go of: taken while it's still held, its key repeating would save a clip.
    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!picked || event.code !== picked.code) return;
      void change(picked.shortcut);
      setPicking(false);
    };
    const change = (shortcut: string) =>
      commands.setSaveShortcut(shortcut).then(
        () => dispatch(setSaveShortcut(shortcut)),
        (e: unknown) => setError(String(e)),
      );
    const stop = () => {
      setError(undefined);
      setPicking(false);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', stop);
      void commands.resumeSaveShortcut();
    };
  }, [picking, dispatch]);

  // Shows the new one now, rather than at the next poll.
  useEffect(() => {
    void commands.getStatus().then((s) => dispatch(statusReceived(s)));
  }, [general.saveShortcut, dispatch]);

  if (!status) return null;

  const reset = () =>
    commands.setSaveShortcut(null).then(
      () => {
        setError(undefined);
        dispatch(setSaveShortcut(null));
      },
      (e: unknown) => setError(String(e)),
    );

  return (
    <div className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            Save clip shortcut
          </label>
          <p className="text-muted-foreground text-sm">
            Saves a clip from anywhere, including in a game, which gets the
            keys too. Click it, then press the keys you want.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {general.saveShortcut !== null && !picking && (
            <Button variant="ghost" onClick={() => void reset()}>
              Use default
            </Button>
          )}
          <Button
            id={id}
            variant="outline"
            className="min-w-36"
            aria-pressed={picking}
            onClick={() => {
              setError(undefined);
              setPicking(true);
            }}
            onBlur={() => {
              // Only what was said while picking: why one was turned down stays.
              if (!picking) return;
              setError(undefined);
              setPicking(false);
            }}
          >
            {picking ? 'Press a shortcut…' : <Kbd>{status.shortcut}</Kbd>}
          </Button>
        </div>
      </div>
      <p role="status" className="text-critical text-sm empty:hidden">
        {error ??
          (!status.shortcutAvailable && !picking
            ? `${status.shortcut} isn't working. Windows or another app may be using it: pick another, or restart Clipper.`
            : null)}
      </p>
    </div>
  );
}
