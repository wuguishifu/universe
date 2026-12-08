import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import {
  ClipGridSkeleton,
  Library,
  parseLibraryView,
} from '@projects/clipper-ui';

import { AppHeader } from '../modules/layout/app-header';
import { prefetchLibrary } from '../modules/library/prefetch';

export const metadata: Metadata = { title: 'Your clips' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * The signed-in user's clips (see proxy.ts), a page at a time. Loaded here for the first paint;
 * after that, the library loads each view in the browser.
 */
export default function LibraryPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        <Suspense fallback={<ClipGridSkeleton />}>
          <PrefetchedLibrary searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  );
}

async function PrefetchedLibrary({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(name, first);
  }
  const prefetched = await prefetchLibrary(parseLibraryView(params));
  if ('redirect' in prefetched) redirect(prefetched.redirect);
  return (
    <HydrationBoundary state={prefetched.state}>
      <Library />
    </HydrationBoundary>
  );
}
