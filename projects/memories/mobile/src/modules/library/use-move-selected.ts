import { useRouter } from 'expo-router';

import type { ItemSelection } from '@libs/photos-library-client';
import { describeMove, type Move } from '@projects/memories-client';

import { BarButtonSheet } from '../../../modules/bar-button-sheet';

type MoveRequest = Move & {
  /** The album they're in. */
  slug: string;
  /** Called once they've moved, or as many as could. */
  onMoved: () => void;
};

// For the sheet about to open: hundreds of items, and a callback, are no good as route params.
let requested: MoveRequest | undefined;

/** What the album's sheet was opened to move, or nothing when it was opened some other way (a link). */
export function getMoveRequest(slug: string) {
  return requested?.slug === slug ? requested : undefined;
}

/** Once the sheet has it, so one opened some other way later doesn't get it too. */
export function clearMoveRequest() {
  requested = undefined;
}

/**
 * Moves the selected items to an album picked in a sheet (`albums/[slug]/move`), then stops
 * selecting. When none are the viewer's to move, it says so out of the bar button it's given the
 * label of instead.
 */
export function useMoveSelected(slug: string, selection: ItemSelection) {
  const router = useRouter();
  return async (from: string) => {
    const move = describeMove(selection.items);
    if (move.itemIds.length === 0) {
      await BarButtonSheet.show({
        from,
        title: move.title,
        message: move.body,
        action: 'OK',
        destructive: false,
      });
      return;
    }
    requested = { ...move, slug, onMoved: selection.end };
    router.push({ pathname: '/albums/[slug]/move', params: { slug } });
  };
}
