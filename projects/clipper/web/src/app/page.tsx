import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AppHeader } from '../modules/layout/app-header';
import { ClipGrid, ClipGridSkeleton } from '../modules/library/clip-grid';

export const metadata: Metadata = { title: 'Your clips' };

/** The signed-in user's clips (see proxy.ts), a page at a time. */
export default function LibraryPage() {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        {/* The grid reads ?page=, which isn't known until the request. */}
        <Suspense fallback={<ClipGridSkeleton />}>
          <ClipGrid />
        </Suspense>
      </main>
    </div>
  );
}
