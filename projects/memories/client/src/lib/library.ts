'use client';

import { ORPCError } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  albumKeys,
  type TimelineSource,
  useSigningWindow,
} from '@libs/photos-library-client';

import { useMemoriesService } from './memories-service';

/** Under `albumKeys.library()`, which the library's live events invalidate. */
export const libraryKeys = {
  months: () => [...albumKeys.library(), 'months'] as const,
  items: () => [...albumKeys.library(), 'items'] as const,
  item: () => [...albumKeys.library(), 'item'] as const,
};

/** Which of the user's library: everything, unless it's narrowed. */
export type LibraryFilter = {
  /** Only what's in none of their albums. */
  unfiled?: boolean;
  /** Only their favorites. */
  favorites?: boolean;
};

const flag = (on: boolean) => (on ? 'true' : 'false');

/** What the user uploaded, newest first, for a `Timeline`. */
export function useLibraryTimeline({
  unfiled = false,
  favorites = false,
}: LibraryFilter = {}): TimelineSource {
  const { client, userId } = useMemoriesService();
  const ready = userId !== null;
  return useMemo(() => {
    const filter = { unfiled, favorites };
    const list = {
      unfiled: flag(unfiled),
      favorites: flag(favorites),
    } as const;
    return {
      ready,
      monthsKey: [...libraryKeys.months(), filter],
      itemsKey: [...libraryKeys.items(), filter],
      months: (query, signal) =>
        client.library.months({ query: { ...query, ...list } }, { signal }),
      items: (query, signal) =>
        client.library.items({ query: { ...query, ...list } }, { signal }),
      ids: (query, signal) =>
        client.library.itemIds({ query: { ...query, ...list } }, { signal }),
    };
  }, [client, ready, unfiled, favorites]);
}

/** One of the user's items and its neighbors in that list, or null when it's gone or not theirs. */
export function useLibraryItem(
  itemId: string,
  {
    unfiled = false,
    favorites = false,
    enabled = true,
  }: LibraryFilter & { enabled?: boolean } = {},
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [
      ...libraryKeys.item(),
      itemId,
      { unfiled, favorites },
      signingWindow,
    ],
    queryFn: async () => {
      try {
        return await client.library.item({
          params: { itemId },
          query: { unfiled: flag(unfiled), favorites: flag(favorites) },
        });
      } catch (error) {
        if (error instanceof ORPCError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    enabled: enabled && userId !== null,
  });
}
