'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  albumKeys,
  dropListedItems,
  expect,
  formatCount,
  ServiceRequestError,
} from '@libs/photos-library-client';
import {
  type AlbumItemSummary,
  MAX_DELETE_ITEMS,
} from '@projects/memories-contracts';

import { libraryKeys } from './library';
import { useMemoriesService } from './memories-service';

/**
 * Deletes items for good, from every album they're in: the album's, or with null, the user's own from
 * their library. They leave its loaded pages as soon as they're gone, and everything else that had
 * them is refetched. Many go in batches: `onBatch` gets how many each deleted, so they're known if a later one fails.
 */
export function useDeleteItems(
  albumId: string | null,
  onBatch?: (deleted: number) => void,
) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (itemIds: string[]) => {
      for (let i = 0; i < itemIds.length; i += MAX_DELETE_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_DELETE_ITEMS);
        const body = { itemIds: batch };
        const { deleted } =
          albumId === null
            ? expect(await client.library.deleteItems({ body }), 200)
            : expect(
                await client.albums.deleteItems({ params: { albumId }, body }),
                200,
              );
        // Each batch as it goes: a later one failing doesn't bring these back.
        dropListedItems(
          queryClient,
          albumId === null ? libraryKeys.items() : albumKeys.items(albumId),
          batch,
        );
        for (const queryKey of [
          albumKeys.items(),
          albumKeys.item(),
          albumKeys.bySlug(),
          albumKeys.albums(),
          albumKeys.library(),
        ]) {
          void queryClient.invalidateQueries({ queryKey });
        }
        onBatch?.(deleted);
      }
    },
  });
}

export type Deletion = {
  /** The selected items the viewer may delete. None: there's nothing to confirm, only to explain. */
  itemIds: string[];
  title: string;
  body: string;
};

/**
 * What deleting the selected items would do, to confirm it. Anyone can select any item, but only
 * whoever added one can delete it, so this leaves what someone else did.
 */
export function describeDeletion(
  selected: readonly Pick<AlbumItemSummary, 'id' | 'canDelete'>[],
): Deletion {
  const itemIds = selected
    .filter((item) => item.canDelete)
    .map((item) => item.id);
  const kept = selected.length - itemIds.length;
  if (itemIds.length === 0) {
    return {
      itemIds,
      title: kept === 1 ? "You can't delete this" : "You can't delete these",
      body: 'Only whoever added something can delete it.',
    };
  }
  const gone = `${itemIds.length === 1 ? "It'll" : "They'll"} be gone from every album, for everyone. You can't undo this.`;
  return {
    itemIds,
    title: `Delete ${formatCount(itemIds.length, 'item')}?`,
    body:
      kept === 0
        ? gone
        : `${gone} The other ${kept === 1 ? 'one was' : `${kept} were`} added by someone else, so only they can delete ${kept === 1 ? 'it' : 'them'}.`,
  };
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader: 'Only whoever added something can delete it.',
  not_found: 'The album is gone.',
  unauthenticated: "You're signed out.",
};

/** What went wrong deleting items, to show. */
export function describeDeleteError(error: unknown): string {
  if (error instanceof ServiceRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
