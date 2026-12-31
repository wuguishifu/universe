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

/**
 * Everything the user uploaded, newest first, for a `Timeline`; `unfiled` is what's in none of their
 * albums.
 */
export function useLibraryTimeline({
  unfiled,
}: {
  unfiled: boolean;
}): TimelineSource {
  const { client, userId } = useMemoriesService();
  const ready = userId !== null;
  return useMemo(() => {
    const list = { unfiled: unfiled ? 'true' : 'false' } as const;
    return {
      ready,
      monthsKey: [...libraryKeys.months(), unfiled],
      itemsKey: [...libraryKeys.items(), unfiled],
      months: (query, signal) =>
        client.library.months({ query: { ...query, ...list } }, { signal }),
      items: (query, signal) =>
        client.library.items({ query: { ...query, ...list } }, { signal }),
      ids: (query, signal) =>
        client.library.itemIds({ query: { ...query, ...list } }, { signal }),
    };
  }, [client, ready, unfiled]);
}

/** One of the user's items and its neighbors in that list, or null when it's gone or not theirs. */
export function useLibraryItem(
  itemId: string,
  { unfiled, enabled = true }: { unfiled: boolean; enabled?: boolean },
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...libraryKeys.item(), itemId, unfiled, signingWindow],
    queryFn: async () => {
      try {
        return await client.library.item({
          params: { itemId },
          query: { unfiled: unfiled ? 'true' : 'false' },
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
