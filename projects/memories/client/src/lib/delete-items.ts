'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  dropAlbumItems,
  expect,
  formatCount,
  ServiceRequestError,
} from '@libs/photos-library-client';
import {
  type AlbumItemSummary,
  MAX_DELETE_ITEMS,
} from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

/**
 * Deletes items from the album for good. They leave its loaded pages as soon as they're gone. Many go
 * in batches: `onBatch` gets how many each deleted, so they're known if a later one fails.
 */
export function useDeleteItems(
  albumId: string,
  onBatch?: (deleted: number) => void,
) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (itemIds: string[]) => {
      for (let i = 0; i < itemIds.length; i += MAX_DELETE_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_DELETE_ITEMS);
        const { deleted } = expect(
          await client.albums.deleteItems({
            params: { albumId },
            body: { itemIds: batch },
          }),
          200,
        );
        // Each batch as it goes: a later one failing doesn't bring these back.
        dropAlbumItems(queryClient, albumId, batch);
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
 * the album's owner can delete what someone else added, so a member's delete leaves those.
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
      body: "Only the album's owner can delete what someone else added.",
    };
  }
  const gone = `${itemIds.length === 1 ? "It'll" : "They'll"} be gone for everyone in this album. You can't undo this.`;
  return {
    itemIds,
    title: `Delete ${formatCount(itemIds.length, 'item')}?`,
    body:
      kept === 0
        ? gone
        : `${gone} The other ${kept === 1 ? 'one was' : `${kept} were`} added by someone else, so only the album's owner can delete ${kept === 1 ? 'it' : 'them'}.`,
  };
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader: "Only the album's owner can delete what someone else added.",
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
