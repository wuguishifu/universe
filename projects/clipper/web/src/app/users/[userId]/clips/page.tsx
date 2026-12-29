import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import {
  ClipGridSkeleton,
  parseUserClipsView,
  UserClips,
} from '@projects/clipper-ui';

import { AppHeader } from '../../../../modules/layout/app-header';
import {
  loadUserProfile,
  prefetchUserClips,
} from '../../../../modules/users/prefetch';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Props = {
  params: Promise<{ userId: string }>;
  searchParams: SearchParams;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { userId } = await params;
  const name = (await loadUserProfile(userId))?.displayName;
  return { title: name ? `${name}’s clips` : 'Public clips' };
}

/**
 * Another user's public clips, for any signed-in user (see proxy.ts), with the library's filters,
 * order and search. Loaded here for the first paint; after that, each view loads in the browser.
 */
export default function UserClipsPage({ params, searchParams }: Props) {
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        <Suspense fallback={<ClipGridSkeleton />}>
          <PrefetchedUserClips params={params} searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  );
}

async function PrefetchedUserClips({ params, searchParams }: Props) {
  const { userId } = await params;
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) query.set(name, first);
  }
  const prefetched = await prefetchUserClips(userId, parseUserClipsView(query));
  if ('redirect' in prefetched) redirect(prefetched.redirect);
  return (
    <HydrationBoundary state={prefetched.state}>
      <UserClips userId={userId} />
    </HydrationBoundary>
  );
}
