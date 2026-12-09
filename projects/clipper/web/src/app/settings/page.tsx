import type { Metadata } from 'next';

import { ClipperSettingsView } from '@projects/clipper-ui';

import { AppHeader } from '../../modules/layout/app-header';

export const metadata: Metadata = { title: 'Settings' };

/** The signed-in user's clipper settings (see proxy.ts). Loaded in the browser. */
export default function SettingsPage() {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 p-4 sm:p-6">
        <h1 className="text-xl font-semibold">Settings</h1>
        <ClipperSettingsView />
      </main>
    </div>
  );
}
