import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@libs/web-ui';

import { AppHeader } from '../modules/layout/app-header';
import { ClipGrid, ClipGridSkeleton } from '../modules/library/clip-grid';
import { isCategory, loadFilters, loadLibrary } from '../modules/library/load';
import { libraryHref, parseLibraryView } from '../modules/library/pages';

export const metadata: Metadata = { title: 'Your clips' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The signed-in user's clips (see proxy.ts), a page at a time. */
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
          <LoadedLibrary searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  );
}

async function LoadedLibrary({ searchParams }: { searchParams: SearchParams }) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(name, first);
  }
  const view = parseLibraryView(params);
  const { category } = view;
  // A category that isn't one (an edited link) is dropped rather than matching nothing.
  if (category !== undefined && !isCategory(category)) {
    redirect(libraryHref('/', { ...view, category: undefined, page: 1 }));
  }
  const query = { ...view, category };

  const [library, filters] = await Promise.all([
    loadLibrary(query),
    loadFilters(query),
  ]);
  if (!library.ok) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Couldn&apos;t load your clips</AlertTitle>
        <AlertDescription>{library.message}</AlertDescription>
      </Alert>
    );
  }
  // A page past the end (cuts were replaced, or an old link) goes to the last one.
  const { pageCount } = library.library;
  if (pageCount > 0 && view.page > pageCount) {
    redirect(libraryHref('/', { ...view, page: pageCount }));
  }
  return (
    <ClipGrid
      view={view}
      library={library.library}
      filters={filters.ok ? filters.filters : null}
    />
  );
}
