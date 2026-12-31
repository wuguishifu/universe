import { Stack } from 'expo-router';

import type { ItemSelection } from '@libs/photos-library-client';

import { AccountButton } from './account-button';
import {
  addingIndicator,
  MENU_LABEL,
  menuButton,
  selectButton,
} from './header-items';

/** The library's header: the account, its menu (which has what to show), and Select. */
export function LibraryHeader({
  selection,
  canSelect,
  unfiled,
  onUnfiledChange,
  adding,
  onAddPhotos,
  onDelete,
  onAddToAlbum,
}: {
  selection: ItemSelection;
  /** Whether there's anything to select. */
  canSelect: boolean;
  /** Whether it's showing only what's in no album. */
  unfiled: boolean;
  onUnfiledChange: (unfiled: boolean) => void;
  /** While the photo picker hands over what was picked. */
  adding: boolean;
  onAddPhotos: () => void;
  /** Deletes what's selected, given the label of the button it's asked from. */
  onDelete: (from: string) => void;
  /** Asks which album to add what's selected to, given the same. */
  onAddToAlbum: (from: string) => void;
}) {
  const menu = adding
    ? addingIndicator()
    : menuButton(
        selection.active
          ? [
              {
                type: 'action',
                label: 'Add to Album',
                icon: { type: 'sfSymbol', name: 'rectangle.stack.badge.plus' },
                disabled: selection.items.length === 0,
                onPress: () => onAddToAlbum(MENU_LABEL),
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
                label: 'Add Photos',
                icon: { type: 'sfSymbol', name: 'plus' },
                onPress: onAddPhotos,
              },
              {
                type: 'submenu',
                label: '',
                inline: true,
                items: [
                  {
                    type: 'action',
                    label: 'All Items',
                    icon: { type: 'sfSymbol', name: 'photo.on.rectangle' },
                    state: unfiled ? 'off' : 'on',
                    onPress: () => onUnfiledChange(false),
                  },
                  {
                    type: 'action',
                    label: 'Not in an Album',
                    icon: { type: 'sfSymbol', name: 'tray' },
                    state: unfiled ? 'on' : 'off',
                    onPress: () => onUnfiledChange(true),
                  },
                ],
              },
            ],
      );

  return (
    <Stack.Screen
      options={{
        headerTransparent: true,
        title: 'Library',
        headerLeft: selection.active ? undefined : () => <AccountButton />,
        unstable_headerRightItems: () =>
          selection.active || canSelect
            ? [menu, selectButton(selection)]
            : [menu],
      }}
    />
  );
}
