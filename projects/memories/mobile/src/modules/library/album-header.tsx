import { Stack, useRouter } from 'expo-router';

import { displayTitle, type ItemSelection } from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { useAddPhotos } from '../upload/use-add-photos';

import {
  addingIndicator,
  MENU_LABEL,
  menuButton,
  selectButton,
} from './header-items';

/** An album's header: its menu, and Select. */
export function AlbumHeader({
  album,
  slug,
  selection,
  onDelete,
  onMove,
}: {
  /** Missing until it's loaded: there's only Back. */
  album: Album | undefined;
  slug: string;
  selection: ItemSelection;
  /** Deletes what's selected, given the label of the button it's asked from. */
  onDelete: (from: string) => void;
  /** Asks where to move what's selected, given the same. */
  onMove: (from: string) => void;
}) {
  const router = useRouter();
  const { adding, addPhotos } = useAddPhotos(
    album && { id: album.id, title: album.title },
  );

  const menu = adding
    ? addingIndicator()
    : menuButton(
        selection.active
          ? [
              {
                type: 'action',
                label: 'Move to Album',
                icon: { type: 'sfSymbol', name: 'folder' },
                disabled: selection.items.length === 0,
                onPress: () => onMove(MENU_LABEL),
              },
              {
                type: 'action',
                label: 'Delete',
                icon: { type: 'sfSymbol', name: 'trash' },
                destructive: true,
                disabled: selection.items.length === 0,
                onPress: () => onDelete(MENU_LABEL),
              },
            ]
          : [
              {
                type: 'action',
                label: 'Share',
                icon: { type: 'sfSymbol', name: 'person.2' },
                onPress: () =>
                  router.push({
                    pathname: '/albums/[slug]/members',
                    params: { slug },
                  }),
              },
              {
                type: 'action',
                label: 'Add Photos',
                icon: { type: 'sfSymbol', name: 'plus' },
                onPress: () => void addPhotos(),
              },
            ],
      );
  const canSelect = selection.active || (album?.itemCount ?? 0) > 0;

  return (
    <Stack.Screen
      options={{
        headerTransparent: true,
        title: album ? displayTitle(album.title) : '',
        headerBackButtonDisplayMode: 'minimal',
        // Leaving the album would lose what's selected.
        headerBackVisible: !selection.active,
        gestureEnabled: !selection.active,
        unstable_headerRightItems: album
          ? () => (canSelect ? [menu, selectButton(selection)] : [menu])
          : undefined,
      }}
    />
  );
}
