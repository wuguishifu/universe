'use client';

import { ORPCError } from '@orpc/client';
import {
  type Mutation,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import {
  albumKeys,
  dropListedItems,
  formatCount,
} from '@libs/photos-library-client';
import {
  MAX_FAVORITE_ITEMS,
  type SelectableItem,
} from '@projects/memories-contracts';

import { libraryKeys } from './library';
import { useMemoriesService } from './memories-service';

/** Items to make favorites, or not. */
export type FavoriteChange = { itemIds: string[]; favorite: boolean };

/** Under `albumKeys.library()`, so the library's live events refresh it too. */
const favoriteIdsKey = [...albumKeys.library(), 'favorite-ids'];
const setFavoritesKey = ['set-favorites'];
/** How long after loading them has failed, retries and all, to try again. */
const RETRY_FAILED_MS = 10_000;

/**
 * Which items are the user's favorites, wherever they're shown, or undefined until that's known. A
 * change shows at once, and goes back if it fails.
 */
export function useFavorites(): ReadonlySet<string> | undefined {
  const { client, userId } = useMemoriesService();
  const { data } = useQuery({
    queryKey: favoriteIdsKey,
    queryFn: ({ signal }) => client.library.favoriteIds({}, { signal }),
    enabled: userId !== null,
    // Without them there's no telling what a heart should show, so nothing can be changed until it works.
    refetchInterval: ({ state }) =>
      state.status === 'error' ? RETRY_FAILED_MS : false,
  });
  const changes = useMutationState({
    filters: { mutationKey: setFavoritesKey, status: 'pending' },
    select: (mutation: Mutation<unknown, Error, FavoriteChange>) =>
      mutation.state.variables,
  });
  return useMemo(
    () => data && withChanges(data.itemIds, changes),
    [data, changes],
  );
}

/** Reads which items are favorites again, and resolves once it has. */
export function useRefreshFavorites() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient.refetchQueries({ queryKey: favoriteIdsKey, type: 'active' }),
    [queryClient],
  );
}

/** The favorites once these changes are made, in order. */
export function withChanges(
  itemIds: readonly string[],
  changes: readonly (FavoriteChange | undefined)[],
): ReadonlySet<string> {
  const favorites = new Set(itemIds);
  for (const change of changes) {
    for (const id of change?.itemIds ?? []) {
      if (change?.favorite) favorites.add(id);
      else favorites.delete(id);
    }
  }
  return favorites;
}

/** Makes items the user uploaded favorites, or not. Many go in batches. */
export function useSetFavorites() {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: setFavoritesKey,
    // One at a time: a heart clicked twice ends up as it was left.
    scope: { id: 'set-favorites' },
    mutationFn: async ({ itemIds, favorite }: FavoriteChange) => {
      const favoritesOnly = { favorites: true };
      const lists = [
        [...libraryKeys.months(), favoritesOnly],
        [...libraryKeys.items(), favoritesOnly],
      ];
      for (let i = 0; i < itemIds.length; i += MAX_FAVORITE_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_FAVORITE_ITEMS);
        await client.library.setFavorites({
          body: { itemIds: batch, favorite },
        });
        // One read before this changed would put it back.
        await queryClient.cancelQueries({ queryKey: favoriteIdsKey });
        queryClient.setQueryData<{ itemIds: string[] }>(
          favoriteIdsKey,
          (was) =>
            was && {
              itemIds: [
                ...withChanges(was.itemIds, [{ itemIds: batch, favorite }]),
              ],
            },
        );
        if (!favorite) {
          dropListedItems(
            queryClient,
            [...libraryKeys.items(), favoritesOnly],
            batch,
          );
        }
        for (const queryKey of lists) {
          // One that isn't open starts over: these would wait in it as new since it was last seen.
          queryClient.removeQueries({ queryKey, type: 'inactive' });
          void queryClient.invalidateQueries({ queryKey });
        }
        for (const queryKey of [favoriteIdsKey, libraryKeys.item()]) {
          void queryClient.invalidateQueries({ queryKey });
        }
      }
    },
  });
}

export type Favoriting = FavoriteChange & {
  /** Whether there's something to say first: some of what's selected is left out. */
  asks: boolean;
  title: string;
  body: string;
};

/**
 * What the Favorite button does to the selected items: makes them favorites, or if they all are, not.
 * Only what's in someone's own library can be one, so this leaves what someone else uploaded.
 */
export function describeFavoriting(
  selected: readonly SelectableItem[],
  favorites: ReadonlySet<string>,
): Favoriting {
  const itemIds = selected
    .filter((item) => item.canDelete)
    .map((item) => item.id);
  const kept = selected.length - itemIds.length;
  const rule = 'Only what you uploaded can be a favorite.';
  if (itemIds.length === 0) {
    return {
      itemIds,
      favorite: true,
      asks: true,
      title:
        kept === 1 ? "You can't favorite this" : "You can't favorite these",
      body: rule,
    };
  }
  const favorite = itemIds.some((id) => !favorites.has(id));
  const items = formatCount(itemIds.length, 'item');
  return {
    itemIds,
    favorite,
    asks: kept > 0,
    title: favorite
      ? `Add ${items} to your favorites?`
      : `Remove ${items} from your favorites?`,
    body:
      kept === 0
        ? 'Only you can see your favorites.'
        : `${rule} The other ${kept === 1 ? 'one was' : `${kept} were`} uploaded by someone else.`,
  };
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader: 'Only what you uploaded can be a favorite.',
  UNAUTHORIZED: "You're signed out.",
};

/** What went wrong changing favorites, to show. */
export function describeFavoriteError(error: unknown): string {
  if (error instanceof ORPCError) {
    const message = MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
