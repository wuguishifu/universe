import type { Stack } from 'expo-router';
import type { ComponentProps } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { ItemSelection } from '@libs/photos-library-client';

/*
 * The header buttons of a screen with a grid, as Photos has them: a menu of what can be done, and
 * Select beside it. While selecting, the menu is for what's selected, and Select becomes a cross.
 *
 * They're the system's own, so on iOS 26 a menu grows out of its button, and Select blurs into the
 * cross. `identifier` is what the system tells them apart by: the menu keeps its own, so it stays put
 * while what's in it changes.
 */

export type HeaderItem = ReturnType<
  NonNullable<
    Extract<
      ComponentProps<typeof Stack.Screen>['options'],
      { unstable_headerRightItems?: unknown }
    >['unstable_headerRightItems']
  >
>[number];

export type MenuItems = Extract<HeaderItem, { type: 'menu' }>['menu']['items'];

/** The menu's label, for a sheet to come out of it. */
export const MENU_LABEL = 'More';

export function menuButton(items: MenuItems): HeaderItem {
  return {
    type: 'menu',
    identifier: 'menu',
    label: '',
    accessibilityLabel: MENU_LABEL,
    icon: { type: 'sfSymbol', name: 'ellipsis' },
    sharesBackground: false,
    menu: {
      // Otherwise it's a choice of one, and what was last tapped gets a checkmark.
      multiselectable: true,
      items,
    },
  };
}

/** The menu for what's selected of the user's own items, wherever they are. */
export function ownItemsMenu({
  count,
  onAddToAlbum,
  onDelete,
}: {
  /** How many are selected. */
  count: number;
  /** Asks which album to add them to, given the label of the button it's asked from. */
  onAddToAlbum: (from: string) => void;
  /** Deletes them, given the same. */
  onDelete: (from: string) => void;
}): MenuItems {
  return [
    {
      type: 'action',
      label: 'Add to Album',
      icon: { type: 'sfSymbol', name: 'rectangle.stack.badge.plus' },
      disabled: count === 0,
      onPress: () => onAddToAlbum(MENU_LABEL),
    },
    {
      type: 'action',
      label: 'Delete',
      icon: { type: 'sfSymbol', name: 'trash' },
      destructive: true,
      disabled: count === 0,
      onPress: () => onDelete(MENU_LABEL),
    },
  ];
}

/** In the menu's place while the photo picker hands over what was picked. */
export function addingIndicator(): HeaderItem {
  return {
    type: 'custom',
    element: (
      <View style={styles.adding}>
        <ActivityIndicator />
      </View>
    ),
  };
}

export function selectButton(selection: ItemSelection): HeaderItem {
  return selection.active
    ? {
        type: 'button',
        identifier: 'stop-selecting',
        label: '',
        accessibilityLabel: 'Stop selecting',
        icon: { type: 'sfSymbol', name: 'xmark' },
        sharesBackground: false,
        onPress: selection.end,
      }
    : {
        type: 'button',
        identifier: 'select',
        label: 'Select',
        sharesBackground: false,
        onPress: () => selection.start(),
      };
}

const styles = StyleSheet.create({
  // As big as the button it stands in for.
  adding: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
