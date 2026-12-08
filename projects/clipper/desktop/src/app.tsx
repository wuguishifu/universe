import { useEffect } from 'react';
import { Outlet } from 'react-router';

import { commands, onClip } from './lib/commands';
import { useWindowVisible } from './lib/use-window-visible';
import { useAppDispatch } from './store';
import { saveFinished, statusFailed, statusReceived } from './store/capture';

/** The root layout: polls the capture status into the store for every screen. */
export function App() {
  const dispatch = useAppDispatch();
  const visible = useWindowVisible();

  useEffect(() => {
    // Saved clips show up in the clip list; a save that failed only here.
    return onClip((event) => dispatch(saveFinished(event.error ?? null)));
  }, [dispatch]);

  useEffect(() => {
    // Nothing to show while the window's hidden in the tray.
    if (!visible) return;
    const poll = () =>
      commands.getStatus().then(
        (s) => dispatch(statusReceived(s)),
        (e: unknown) => dispatch(statusFailed(String(e))),
      );
    poll();
    const timer = setInterval(poll, 1000);
    return () => clearInterval(timer);
  }, [dispatch, visible]);

  return <Outlet />;
}
