import type { Metadata } from 'next';

import { AppHeader } from '../modules/layout/app-header';
import { ClipGrid } from '../modules/library/clip-grid';

export const metadata: Metadata = { title: 'Your clips' };

/** The signed-in user's clips (see proxy.ts). */
export default function LibraryPage() {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        <ClipGrid />
      </main>
    </div>
  );
}
