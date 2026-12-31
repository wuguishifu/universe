import { useRouter } from 'expo-router';

import type { ItemSelection } from '@libs/photos-library-client';
import { describeMove } from '@projects/memories-client';

import { BarButtonSheet } from '../../../modules/bar-button-sheet';

import { setAlbumRequest } from './album-request';
import { albumList } from './timeline/viewed-list';

/**
 * Moves the selected items to an album picked in a sheet (`albums/[slug]/move`), then stops
 * selecting. When none are the viewer's to move, it says so out of the bar button it's given the
 * label of instead.
 */
export function useMoveSelected(
  { id, slug }: { id: string; slug: string },
  selection: ItemSelection,
) {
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
    setAlbumRequest({
      ...move,
      listName: albumList(slug),
      fromAlbumId: id,
      onDone: selection.end,
    });
    router.push({ pathname: '/albums/[slug]/move', params: { slug } });
  };
}
