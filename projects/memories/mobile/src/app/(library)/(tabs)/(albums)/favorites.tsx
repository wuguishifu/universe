import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import {
  formatCount,
  timelineMonths,
  useItemSelection,
} from '@libs/photos-library-client';
import { useLibraryTimeline } from '@projects/memories-client';

import { useHideBottomBar } from '../../../../modules/library/bottom-bar';
import { GridHeader } from '../../../../modules/library/grid-header';
import { GridMeta } from '../../../../modules/library/grid-meta';
import {
  menuButton,
  ownItemsMenu,
  selectButton,
} from '../../../../modules/library/header-items';
import { SelectionToolbar } from '../../../../modules/library/selection-toolbar';
import { TimelineGrid } from '../../../../modules/library/timeline/timeline-grid';
import { FAVORITES_LIST } from '../../../../modules/library/timeline/viewed-list';
import { useAddSelected } from '../../../../modules/library/use-add-selected';
import { useDeleteSelected } from '../../../../modules/library/use-delete-selected';
import { useFavoriteSelected } from '../../../../modules/library/use-favorite-selected';
import { Message } from '../../../../modules/ui/ui';

/** What the user marked with a heart, in a grid like their library's. */
export default function FavoritesScreen() {
  const router = useRouter();
  const source = useLibraryTimeline({ favorites: true });
  // The grid's own query.
  const { data } = useQuery(timelineMonths(source));
  const total = data?.months.reduce((sum, { count }) => sum + count, 0);
  const selection = useItemSelection();
  useHideBottomBar(selection.active);

  const { deleting, confirmDelete } = useDeleteSelected(null, selection);
  const favoriting = useFavoriteSelected(selection);
  const addSelected = useAddSelected(selection, FAVORITES_LIST);
  const open = useCallback(
    (itemId: string) =>
      router.push({ pathname: '/favorites/[itemId]', params: { itemId } }),
    [router],
  );

  const buttons = [];
  if (selection.active) {
    buttons.push(
      menuButton(
        ownItemsMenu({
          count: selection.items.length,
          onAddToAlbum: (from) => void addSelected(from),
          onDelete: (from) => void confirmDelete(from),
        }),
      ),
    );
  }
  if (selection.active || total) buttons.push(selectButton(selection));

  return (
    <>
      <GridHeader title="Favorites" selection={selection} buttons={buttons} />
      {/* Every one is a favorite: a heart on each would say nothing. */}
      <TimelineGrid
        name={FAVORITES_LIST}
        source={source}
        selection={selection}
        onOpen={open}
        header={
          <GridMeta sample="1,234 items">
            {total !== undefined && formatCount(total, 'item')}
          </GridMeta>
        }
        empty={
          <Message
            title="No favorites yet"
            body="Tap the heart on anything you uploaded, and it shows up here. Only you can see your favorites."
          />
        }
      />
      {selection.active && (
        <SelectionToolbar
          count={selection.items.length}
          deleting={deleting}
          onDelete={(from) => void confirmDelete(from)}
          favoriting={favoriting}
        />
      )}
    </>
  );
}
