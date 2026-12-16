'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  albumKeys,
  displayTitle,
  dropAlbumItems,
  expect,
  formatCount,
  ServiceRequestError,
} from '@libs/photos-library-client';
import {
  type Album,
  type AlbumItemSummary,
  MAX_MOVE_ITEMS,
} from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

export type Moved = {
  /** How many are in the other album now. */
  moved: number;
  /** How many stayed, because the other album has the same file. */
  duplicates: number;
};

/**
 * Moves items from the album to another. They leave its loaded pages as soon as they've moved. A big
 * move goes in batches: `onBatch` gets how many each moved, so they're known if a later one fails.
 */
export function useMoveItems(
  albumId: string,
  onBatch?: (moved: number) => void,
) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      itemIds,
      toAlbumId,
    }: {
      itemIds: string[];
      toAlbumId: string;
    }): Promise<Moved> => {
      const total: Moved = { moved: 0, duplicates: 0 };
      for (let i = 0; i < itemIds.length; i += MAX_MOVE_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_MOVE_ITEMS);
        const { moved, duplicates } = expect(
          await client.albums.moveItems({
            params: { albumId },
            body: { itemIds: batch, toAlbumId },
          }),
          200,
        );
        total.moved += moved;
        total.duplicates += duplicates.length;
        // Each batch as it goes: a later one failing doesn't bring these back.
        const stayed = new Set(duplicates);
        dropAlbumItems(
          queryClient,
          albumId,
          batch.filter((id) => !stayed.has(id)),
        );
        void queryClient.invalidateQueries({
          queryKey: albumKeys.items(toAlbumId),
        });
        onBatch?.(moved);
      }
      return total;
    },
  });
}

export type Move = {
  /** The selected items the viewer may move. None: there's nothing to choose, only to explain. */
  itemIds: string[];
  title: string;
  body: string;
};

/**
 * What moving the selected items would do, to show while choosing where. Anyone can select any item,
 * but only the album's owner can move what someone else added, so a member's move leaves those.
 */
export function describeMove(
  selected: readonly Pick<AlbumItemSummary, 'id' | 'canDelete'>[],
): Move {
  const itemIds = selected
    .filter((item) => item.canDelete)
    .map((item) => item.id);
  const kept = selected.length - itemIds.length;
  if (itemIds.length === 0) {
    return {
      itemIds,
      title: kept === 1 ? "You can't move this" : "You can't move these",
      body: "Only the album's owner can move what someone else added.",
    };
  }
  const leaves = `${itemIds.length === 1 ? "It'll" : "They'll"} leave this album for everyone in it.`;
  return {
    itemIds,
    title: `Move ${formatCount(itemIds.length, 'item')}`,
    body:
      kept === 0
        ? leaves
        : `${leaves} The other ${kept === 1 ? 'one was' : `${kept} were`} added by someone else, so only the album's owner can move ${kept === 1 ? 'it' : 'them'}.`,
  };
}

/** What to say about items that didn't move, or null when they all did. */
export function describeStayed(
  { moved, duplicates }: Moved,
  to: Pick<Album, 'title'>,
): { title: string; body: string } | null {
  if (duplicates === 0) return null;
  const title = displayTitle(to.title);
  const one = duplicates === 1;
  if (moved === 0) {
    return {
      title: one ? "It's already there" : "They're already there",
      body: `${title} already has ${one ? 'this' : 'all of these'}, so nothing moved.`,
    };
  }
  return {
    title: `Moved ${formatCount(moved, 'item')}`,
    body: `${title} already had the other ${one ? 'one, so it' : `${duplicates}, so they`} stayed here.`,
  };
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader: "Only the album's owner can move what someone else added.",
  not_found: "One of the albums is gone, or isn't shared with you anymore.",
  unauthenticated: "You're signed out.",
};

/** What went wrong moving items, to show. */
export function describeMoveError(error: unknown): string {
  if (error instanceof ServiceRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
