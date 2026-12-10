import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { dehydrate, type DehydratedState } from '@tanstack/react-query';
import { cache } from 'react';

import type { UserProfile } from '@projects/clipper-contracts';
import {
  clipperKeys,
  createClipperQueryClient,
  type LibraryView,
  libraryHref,
  normalizeView,
  userCutsFiltersQuery,
  userCutsQuery,
  userProfileQuery,
} from '@projects/clipper-ui';

import { clipperServiceClient } from '../clipper-service/client';

import { userClipsPath } from './paths';

/**
 * The user as others see them, as the signed-in user asks; null when it can't be loaded. Once per
 * request, for both the page's title and the page.
 */
export const loadUserProfile = cache(
  async (userId: string): Promise<UserProfile | null> => {
    const client = clipperServiceClient(
      (await convexAuthNextjsToken()) ?? null,
    );
    try {
      return await createClipperQueryClient().fetchQuery(
        userProfileQuery(client, userId),
      );
    } catch {
      return null;
    }
  },
);

/**
 * Loads a view of the user's public clips on the server, as the signed-in user, for the page to
 * hydrate (see prefetchLibrary): the same, at the user's path.
 */
export async function prefetchUserClips(
  userId: string,
  view: LibraryView,
): Promise<{ redirect: string } | { state: DehydratedState }> {
  const pathname = userClipsPath(userId);
  const query = normalizeView(view);
  if (libraryHref(pathname, query) !== libraryHref(pathname, view)) {
    return { redirect: libraryHref(pathname, query) };
  }
  const client = clipperServiceClient((await convexAuthNextjsToken()) ?? null);
  const queryClient = createClipperQueryClient();
  const pageQuery = userCutsQuery(client, userId, query);
  const [profile] = await Promise.all([
    loadUserProfile(userId),
    queryClient.prefetchQuery(pageQuery),
    queryClient.prefetchQuery(userCutsFiltersQuery(client, userId, query)),
  ]);
  if (profile) {
    queryClient.setQueryData(
      clipperKeys.user(userId)._ctx.profile.queryKey,
      profile,
    );
  }
  const pageCount = queryClient.getQueryData(pageQuery.queryKey)?.pageCount;
  const last = normalizeView(view, pageCount);
  if (last.page !== query.page) {
    return { redirect: libraryHref(pathname, last) };
  }
  return { state: dehydrate(queryClient) };
}
