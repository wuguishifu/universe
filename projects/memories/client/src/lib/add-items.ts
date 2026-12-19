'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  albumKeys,
  displayTitle,
  expect,
  formatCount,
  ServiceRequestError,
} from '@libs/photos-library-client';
import {
  type Album,
  type AlbumItemSummary,
  MAX_ADD_ITEMS,
} from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

export type Added = {
  /** How many are in the album now, and weren't. */
  added: number;
  /** How many weren't added, because the album has them already. */
  duplicates: number;
};

/**
 * Adds items the user uploaded to an album; they stay wherever else they are. Many go in batches:
 * `onBatch` gets how many each added, so they're known if a later one fails.
 */
export function useAddItems(onBatch?: (added: number) => void) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      itemIds,
      toAlbumId,
    }: {
      itemIds: string[];
      toAlbumId: string;
    }): Promise<Added> => {
      const total: Added = { added: 0, duplicates: 0 };
      for (let i = 0; i < itemIds.length; i += MAX_ADD_ITEMS) {
        const { added, duplicates } = expect(
          await client.albums.addItems({
            params: { albumId: toAlbumId },
            body: { itemIds: itemIds.slice(i, i + MAX_ADD_ITEMS) },
          }),
          200,
        );
        total.added += added;
        total.duplicates += duplicates.length;
        for (const queryKey of [
          albumKeys.items(toAlbumId),
          albumKeys.item(),
          albumKeys.bySlug(),
          albumKeys.albums(),
          albumKeys.library(),
        ]) {
          void queryClient.invalidateQueries({ queryKey });
        }
        onBatch?.(added);
      }
      return total;
    },
  });
}

export type Addition = {
  /** The selected items the viewer may add. None: there's nothing to choose, only to explain. */
  itemIds: string[];
  title: string;
  body: string;
};

/**
 * What adding the selected items to an album would do, to show while choosing which. Only whoever
 * uploaded one can add it, so this leaves what someone else did.
 */
export function describeAddition(
  selected: readonly Pick<AlbumItemSummary, 'id' | 'canDelete'>[],
): Addition {
  const itemIds = selected
    .filter((item) => item.canDelete)
    .map((item) => item.id);
  const kept = selected.length - itemIds.length;
  if (itemIds.length === 0) {
    return {
      itemIds,
      title: kept === 1 ? "You can't add this" : "You can't add these",
      body: 'Only whoever uploaded something can add it to another album.',
    };
  }
  const seen = `Everyone in the album will see ${itemIds.length === 1 ? 'it' : 'them'}.`;
  return {
    itemIds,
    title: `Add ${formatCount(itemIds.length, 'item')} to an album`,
    body:
      kept === 0
        ? seen
        : `${seen} The other ${kept === 1 ? 'one was' : `${kept} were`} uploaded by someone else, so only they can add ${kept === 1 ? 'it' : 'them'}.`,
  };
}

/** What to say about items the album had already, or null when they were all added. */
export function describeNotAdded(
  { added, duplicates }: Added,
  to: Pick<Album, 'title'>,
): { title: string; body: string } | null {
  if (duplicates === 0) return null;
  const title = displayTitle(to.title);
  const one = duplicates === 1;
  if (added === 0) {
    return {
      title: one ? "It's already there" : "They're already there",
      body: `${title} already has ${one ? 'this' : 'all of these'}.`,
    };
  }
  return {
    title: `Added ${formatCount(added, 'item')}`,
    body: `${title} already had the other ${one ? 'one' : duplicates}.`,
  };
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader: 'Only whoever uploaded something can add it to another album.',
  not_found: "The album is gone, or isn't shared with you anymore.",
  unauthenticated: "You're signed out.",
};

/** What went wrong adding items, to show. */
export function describeAddError(error: unknown): string {
  if (error instanceof ServiceRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
