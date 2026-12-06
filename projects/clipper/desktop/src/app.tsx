import { useEffect, useState } from 'react';

import { type CaptureStatus, commands, onClip } from './lib/commands';
import { useWindowVisible } from './lib/use-window-visible';
import { HomeScreen } from './screens/home-screen';
import { SettingsScreen } from './screens/settings-screen';

type Screen = 'home' | 'settings';

export function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [status, setStatus] = useState<CaptureStatus>();
  const [error, setError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const visible = useWindowVisible();

  useEffect(() => {
    // Saved clips show up in the clip list; a save that failed only here.
    return onClip((event) => setSaveError(event.error ?? undefined));
  }, []);

  useEffect(() => {
    // Nothing to show while the window's hidden in the tray.
    if (!visible) return;
    const poll = () =>
      commands.getStatus().then(
        (s) => {
          setStatus(s);
          setError(undefined);
        },
        (e: unknown) => setError(String(e)),
      );
    poll();
    const timer = setInterval(poll, 1000);
    return () => clearInterval(timer);
  }, [visible]);

  return screen === 'settings' ? (
    <SettingsScreen status={status} onBack={() => setScreen('home')} />
  ) : (
    <HomeScreen
      status={status}
      error={error}
      saveError={saveError}
      onOpenSettings={() => setScreen('settings')}
    />
  );
}
