import {
  keepPreviousData,
  queryOptions,
  useQuery,
} from '@tanstack/react-query';

import type { LibraryFilters, LibraryPage } from '@projects/clipper-contracts';

import {
  type ClipperClient,
  useClipperClient,
} from '../providers/clipper-service-provider';
import { reach } from '../service/errors';
import { clipperKeys } from '../service/keys';

import type { ValidLibraryView } from './view';

/** What clipper-service is asked for to show `view`, of a library or a user's public cuts. */
export function libraryQueryOf(view: ValidLibraryView) {
  return {
    page: view.page,
    order: view.order,
    game: view.game,
    category: view.category,
    q: view.q,
  };
}

/** `isNew` as a query string has it. Only the user's own library takes it. */
function isNewParam(view: ValidLibraryView) {
  return view.isNew ? 'true' : undefined;
}

/** A page of the signed-in user's library, as `view` picks it. */
export function libraryPageQuery(
  client: ClipperClient,
  view: ValidLibraryView,
) {
  const query = { ...libraryQueryOf(view), isNew: isNewParam(view) };
  return queryOptions({
    queryKey: clipperKeys.library._ctx.page(query).queryKey,
    queryFn: async ({ signal }): Promise<LibraryPage> => {
      return await reach(() => client.library.page({ query }, { signal }));
    },
  });
}

/** The games and categories the library can be narrowed to, counted within the other filter. */
export function libraryFiltersQuery(
  client: ClipperClient,
  view: ValidLibraryView,
) {
  const query = {
    game: view.game,
    category: view.category,
    isNew: isNewParam(view),
  };
  return queryOptions({
    queryKey: clipperKeys.library._ctx.filters(query).queryKey,
    queryFn: async ({ signal }): Promise<LibraryFilters> => {
      return await reach(() => client.library.filters({ query }, { signal }));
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
