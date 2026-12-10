import { Outlet } from 'react-router';

/** Settings: a page per area, picked from the app's sidebar and rendered in the outlet. */
export function SettingsScreen() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-8 p-8">
      <Outlet />
    </main>
  );
}
