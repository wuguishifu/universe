import {
  keepPreviousData,
  queryOptions,
  useQuery,
} from '@tanstack/react-query';

import type {
  LibraryFilters,
  LibraryPage,
  UserProfile,
} from '@projects/clipper-contracts';

import { libraryQueryOf } from '../library/queries';
import type { ValidLibraryView } from '../library/view';
import {
  type ClipperClient,
  useClipperClient,
} from '../providers/clipper-service-provider';
import { reach, responseError } from '../service/errors';
import { clipperKeys } from '../service/keys';

/** Another user as they're shown: their name, if they chose one. */
export function userProfileQuery(client: ClipperClient, userId: string) {
  return queryOptions({
    queryKey: clipperKeys.user(userId)._ctx.profile.queryKey,
    queryFn: async ({ signal }): Promise<UserProfile> => {
      const response = await reach(() =>
        client.users.get({ params: { userId }, fetchOptions: { signal } }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

/** A page of the user's public cuts, as `view` picks it, the same as a library's. */
export function userCutsQuery(
  client: ClipperClient,
  userId: string,
  view: ValidLibraryView,
) {
  const query = libraryQueryOf(view);
  return queryOptions({
    queryKey: clipperKeys.user(userId)._ctx.cuts(query).queryKey,
    queryFn: async ({ signal }): Promise<LibraryPage> => {
      const response = await reach(() =>
        client.users.cuts({
          params: { userId },
          query,
          fetchOptions: { signal },
        }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

/** The games and categories the user's public cuts can be narrowed to. */
export function userCutsFiltersQuery(
  client: ClipperClient,
  userId: string,
  view: ValidLibraryView,
) {
  const query = { game: view.game, category: view.category };
  return queryOptions({
    queryKey: clipperKeys.user(userId)._ctx.filters(query).queryKey,
    queryFn: async ({ signal }): Promise<LibraryFilters> => {
      const response = await reach(() =>
        client.users.filters({
          params: { userId },
          query,
          fetchOptions: { signal },
        }),
      );
      if (response.status === 200) return response.body;
      throw responseError(response);
    },
  });
}

export function useUserProfile(userId: string) {
  const client = useClipperClient();
  return useQuery(userProfileQuery(client, userId));
}

/** The page for `view`. While another view loads, the last one's stays (`isPlaceholderData`). */
export function useUserCuts(userId: string, view: ValidLibraryView) {
  const client = useClipperClient();
  return useQuery({
    ...userCutsQuery(client, userId, view),
    placeholderData: keepPreviousData,
  });
}

export function useUserCutsFilters(userId: string, view: ValidLibraryView) {
  const client = useClipperClient();
  return useQuery({
    ...userCutsFiltersQuery(client, userId, view),
    placeholderData: keepPreviousData,
  });
}
