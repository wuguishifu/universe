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
  MAX_REMOVE_ITEMS,
} from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

/**
 * Takes items out of the album, without deleting them. They leave its loaded pages as soon as they're
 * out. Many go in batches: `onBatch` gets how many each took out, so they're known if a later one
 * fails.
 */
export function useRemoveItems(
  albumId: string,
  onBatch?: (removed: number) => void,
) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (itemIds: string[]) => {
      for (let i = 0; i < itemIds.length; i += MAX_REMOVE_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_REMOVE_ITEMS);
        const { removed } = expect(
          await client.albums.removeItems({
            params: { albumId },
            body: { itemIds: batch },
          }),
          200,
        );
        // Each batch as it goes: a later one failing doesn't bring these back.
        dropAlbumItems(queryClient, albumId, batch);
        onBatch?.(removed);
      }
    },
  });
}

export type Removal = {
  /** The selected items the viewer may take out. None: there's nothing to confirm, only to explain. */
  itemIds: string[];
  title: string;
  body: string;
};

/**
 * What taking the selected items out of the album would do, to confirm it. Its owner can take out any
 * of them, and anyone else only what they uploaded.
 */
export function describeRemoval(
  selected: readonly Pick<AlbumItemSummary, 'id' | 'canDelete'>[],
  { isOwner }: { isOwner: boolean },
): Removal {
  const removable = selected.filter((item) => isOwner || item.canDelete);
  const itemIds = removable.map((item) => item.id);
  const kept = selected.length - itemIds.length;
  if (itemIds.length === 0) {
    return {
      itemIds,
      title: kept === 1 ? "You can't remove this" : "You can't remove these",
      body: "Only the album's owner, or whoever uploaded something, can remove it.",
    };
  }
  const one = itemIds.length === 1;
  const yours = removable.filter((item) => item.canDelete).length;
  const stays =
    yours === itemIds.length
      ? `${one ? 'It stays' : 'They stay'} in your library.`
      : yours === 0
        ? `${one ? 'It stays' : 'They stay'} in the library of whoever uploaded ${one ? 'it' : 'them'}.`
        : 'Each stays in the library of whoever uploaded it.';
  const leaves = `${one ? "It'll" : "They'll"} leave this album for everyone in it. ${stays}`;
  return {
    itemIds,
    title: `Remove ${formatCount(itemIds.length, 'item')} from this album?`,
    body:
      kept === 0
        ? leaves
        : `${leaves} The other ${kept === 1 ? 'one was' : `${kept} were`} uploaded by someone else, so only they or the album's owner can remove ${kept === 1 ? 'it' : 'them'}.`,
  };
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader:
    "Only the album's owner, or whoever uploaded something, can remove it.",
  not_found: "The album is gone, or isn't shared with you anymore.",
  unauthenticated: "You're signed out.",
};

/** What went wrong taking items out, to show. */
export function describeRemoveError(error: unknown): string {
  if (error instanceof ServiceRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
