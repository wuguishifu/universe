'use client';

import { useEffect } from 'react';

import { ClipGrid, ClipGridSkeleton } from '../library/clip-grid';
import {
  libraryHref,
  normalizeView,
  parseUserClipsView,
} from '../library/view';
import { useClipperUi, userClipsPath } from '../providers/clipper-ui-provider';
import { ServiceErrorState } from '../service/service-error-state';

import { useUserCuts, useUserCutsFilters, useUserProfile } from './queries';

/**
 * Another user's public clips, as the library shows the signed-in user's own: a page at a time,
 * of one game and/or category, newest or oldest first, or a search, as the URL's query string
 * says (see Library). Only public clips, even when it's the signed-in user's own: it's what anyone
 * else sees. A user ID that isn't anyone's looks like a user with no public clips.
 *
 * Needs the app's `routes.userClips`.
 */
export function UserClips({ userId }: { userId: string }) {
  // Another user starts afresh: while a view loads, the last one's clips stay on screen, which
  // would show one user's clips under the next one's name.
  return <ClipsOfUser key={userId} userId={userId} />;
}

function ClipsOfUser({ userId }: { userId: string }) {
  const { routes, useNavigate, useSearchParams } = useClipperUi();
  const pathname = userClipsPath(routes, userId);
  const navigate = useNavigate();
  const view = parseUserClipsView(useSearchParams());
  const query = normalizeView(view);
  const profile = useUserProfile(userId);
  const page = useUserCuts(userId, query);
  const filters = useUserCutsFilters(userId, query);

  // The last view's page count says nothing about this one's, so it waits for its own.
  const pageCount = page.isPlaceholderData ? undefined : page.data?.pageCount;
  const current = libraryHref(pathname, view);
  const shown = libraryHref(pathname, normalizeView(view, pageCount));
  useEffect(() => {
    if (shown !== current) navigate(shown, { replace: true });
  }, [shown, current, navigate]);

  if (page.data === undefined) {
    return page.isError ? (
      <ServiceErrorState
        error={page.error}
        title="Couldn't load these clips"
        onRetry={() => void page.refetch()}
      />
    ) : (
      <ClipGridSkeleton />
    );
  }
  // Waits for their name, so the heading doesn't change under the clips. Without it (it couldn't
  // be loaded) they're shown as someone who hasn't chosen one.
  if (profile.isPending) return <ClipGridSkeleton />;
  return (
    <ClipGrid
      view={query}
      library={page.data}
      filters={filters.data ?? null}
      pending={page.isPlaceholderData}
      onExpired={() => void page.refetch({ cancelRefetch: false })}
      user={profile.data ?? { userId, displayName: null }}
    />
  );
}
