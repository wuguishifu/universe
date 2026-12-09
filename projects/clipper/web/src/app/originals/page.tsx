import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Originals, OriginalsSkeleton } from '@projects/clipper-ui';

import { AppHeader } from '../../modules/layout/app-header';

export const metadata: Metadata = { title: 'Originals' };

/** The signed-in user's uploaded recordings (see proxy.ts), to cut by hand. Loaded in the browser. */
export default function OriginalsPage() {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        <Suspense fallback={<OriginalsSkeleton />}>
          <Originals />
        </Suspense>
      </main>
    </div>
  );
}
