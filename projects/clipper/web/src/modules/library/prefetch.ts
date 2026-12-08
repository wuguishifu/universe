import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { dehydrate, type DehydratedState } from '@tanstack/react-query';

import {
  createClipperQueryClient,
  type LibraryView,
  libraryFiltersQuery,
  libraryHref,
  libraryPageQuery,
  normalizeView,
} from '@projects/clipper-ui';

import { clipperServiceClient } from '../clipper-service/client';

/**
 * Loads the library's view on the server, as the signed-in user, for the page to hydrate: the
 * first paint has the clips, and the browser loads only what comes after. A view that can't be
 * shown is a `redirect` to the one that can. A failed load isn't kept, so the browser tries again
 * and shows why.
 */
export async function prefetchLibrary(
  view: LibraryView,
): Promise<{ redirect: string } | { state: DehydratedState }> {
  const query = normalizeView(view);
  if (libraryHref('/', query) !== libraryHref('/', view)) {
    return { redirect: libraryHref('/', query) };
  }
  const client = clipperServiceClient((await convexAuthNextjsToken()) ?? null);
  const queryClient = createClipperQueryClient();
  const pageQuery = libraryPageQuery(client, query);
  await Promise.all([
    queryClient.prefetchQuery(pageQuery),
    queryClient.prefetchQuery(libraryFiltersQuery(client, query)),
  ]);
  const pageCount = queryClient.getQueryData(pageQuery.queryKey)?.pageCount;
  const last = normalizeView(view, pageCount);
  if (last.page !== query.page) return { redirect: libraryHref('/', last) };
  return { state: dehydrate(queryClient) };
}
