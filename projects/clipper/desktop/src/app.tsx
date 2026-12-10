import { useEffect } from 'react';
import { Outlet } from 'react-router';

import {
  saveFinished,
  statusFailed,
  statusReceived,
} from './modules/capture/store/capture-slice';
import { useLibraryRefresh } from './modules/library/hooks/use-library-refresh';
import { ClipperProviders } from './modules/library/lib/clipper-providers';
import { SettingsDialog } from './modules/settings/components/settings-dialog';
import { useSyncUploads } from './modules/settings/hooks/use-sync-uploads';
import { useAppDispatch } from './modules/store';
import { useWindowVisible } from './modules/tauri/hooks/use-window-visible';
import { commands, onClip } from './modules/tauri/lib/commands';
import { SidebarLayout } from './sidebar';

/**
 * The root layout: the sidebar beside the open screen. Polls the capture status into the store for
 * every screen, and gives every screen the shared clipper views' providers.
 */
export function App() {
  const dispatch = useAppDispatch();
  const visible = useWindowVisible();
  useLibraryRefresh();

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

  return (
    <ClipperProviders>
      <SyncUploads />
      <SidebarLayout>
        <Outlet />
      </SidebarLayout>
      <SettingsDialog />
    </ClipperProviders>
  );
}

/** Inside ClipperProviders, which the account's settings load through. */
function SyncUploads() {
  useSyncUploads();
  return null;
}
