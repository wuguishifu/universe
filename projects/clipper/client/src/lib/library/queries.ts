import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';

import type { LibraryFilters, LibraryPage } from '@projects/clipper-contracts';

import {
  type ClipperClient,
  useClipperClient,
} from '../service/clipper-service-provider';
import { reach, responseError } from '../service/errors';
import { clipperKeys } from '../service/keys';

import type { LibraryListView, ValidLibraryView } from './view';

/** What clipper-service is asked for to show `view`, of a library or a user's public cuts. */
export function libraryQueryOf(view: ValidLibraryView) {
  return {
    page: view.page,
    order: view.order,
    game: view.game,
    category: view.category,
    q: view.q,
    mode: view.q !== undefined && view.exact ? ('words' as const) : undefined,
  };
}

/** A page of the signed-in user's library, as `view` picks it. */
export function libraryPageQuery(
  client: ClipperClient,
  view: ValidLibraryView,
) {
  const query = libraryQueryOf(view);
  return queryOptions({
    queryKey: clipperKeys.library._ctx.page(query).queryKey,
    queryFn: async ({ signal }): Promise<LibraryPage> => {
      const response = await reach(() =>
        client.library.page({ query, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

/** The games and categories the library can be narrowed to, counted within the other filter. */
export function libraryFiltersQuery(
  client: ClipperClient,
  view: ValidLibraryView,
) {
  const query = { game: view.game, category: view.category };
  return queryOptions({
    queryKey: clipperKeys.library._ctx.filters(query).queryKey,
    queryFn: async ({ signal }): Promise<LibraryFilters> => {
      const response = await reach(() =>
        client.library.filters({ query, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

/** The page for `view`. While another view loads, the last one's stays (`isPlaceholderData`). */
export function useLibraryPage(view: ValidLibraryView) {
  const client = useClipperClient();
  return useQuery({
    ...libraryPageQuery(client, view),
    placeholderData: keepPreviousData,
  });
}

export function useLibraryFilters(view: ValidLibraryView) {
  const client = useClipperClient();
  return useQuery({
    ...libraryFiltersQuery(client, view),
    placeholderData: keepPreviousData,
  });
}

/** The library as one list, for `view`: its pages one after another, each asked for in turn. */
export function libraryInfiniteQuery(
  client: ClipperClient,
  view: LibraryListView,
) {
  const queryOf = (page: number) => libraryQueryOf({ ...view, page });
  return infiniteQueryOptions({
    queryKey: clipperKeys.library._ctx.infinite(queryOf(1)).queryKey,
    queryFn: async ({ signal, pageParam }): Promise<LibraryPage> => {
      const response = await reach(() =>
        client.library.page({
          query: queryOf(pageParam),
          fetchOptions: { signal },
        }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
    initialPageParam: 1,
    getNextPageParam: (last, _pages, page) =>
      page < last.pageCount ? page + 1 : undefined,
  });
}

/** The list for `view`. While another view loads, the last one's stays (`isPlaceholderData`). */
export function useLibraryInfinite(view: LibraryListView) {
  const client = useClipperClient();
  return useInfiniteQuery({
    ...libraryInfiniteQuery(client, view),
    placeholderData: keepPreviousData,
  });
}
