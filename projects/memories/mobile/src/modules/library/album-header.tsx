import { useRouter } from 'expo-router';

import { displayTitle, type ItemSelection } from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { useAddPhotos } from '../upload/use-add-photos';

import { GridHeader } from './grid-header';
import {
  addingIndicator,
  MENU_LABEL,
  menuButton,
  type MenuItems,
  selectButton,
} from './header-items';

/** An album's header: its menu (which has how to show its collections), and Select. */
export function AlbumHeader({
  album,
  hasCollections,
  grouped,
  onGroupedChange,
  selection,
  onDelete,
  onMove,
}: {
  album: Album;
  /** Without any, there's nothing to choose between. */
  hasCollections: boolean;
  /** Whether each collection is one square, rather than all its items. */
  grouped: boolean;
  onGroupedChange: (grouped: boolean) => void;
  selection: ItemSelection;
  /** Deletes what's selected, given the label of the button it's asked from. */
  onDelete: (from: string) => void;
  /** Asks where to move what's selected, given the same. */
  onMove: (from: string) => void;
}) {
  const router = useRouter();
  const { adding, addPhotos } = useAddPhotos({
    id: album.id,
    title: album.title,
  });

  const viewItems: MenuItems = [
    {
      type: 'submenu',
      label: '',
      inline: true,
      items: [
        {
          type: 'action',
          label: 'Grouped',
          icon: { type: 'sfSymbol', name: 'square.grid.3x3.square' },
          state: grouped ? 'on' : 'off',
          onPress: () => onGroupedChange(true),
        },
        {
          type: 'action',
          label: 'Everything',
          icon: { type: 'sfSymbol', name: 'square.grid.3x3' },
          state: grouped ? 'off' : 'on',
          onPress: () => onGroupedChange(false),
        },
      ],
    },
  ];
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
                    params: { slug: album.slug },
                  }),
              },
              {
                type: 'action',
                label: 'Add Photos',
                icon: { type: 'sfSymbol', name: 'plus' },
                onPress: () => void addPhotos(),
              },
              ...(hasCollections ? viewItems : []),
            ],
      );
  const canSelect = selection.active || album.itemCount > 0;

  return (
    <GridHeader
      title={displayTitle(album.title)}
      selection={selection}
      buttons={canSelect ? [menu, selectButton(selection)] : [menu]}
    />
  );
}
