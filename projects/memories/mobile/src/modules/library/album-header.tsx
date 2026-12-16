import { Stack, useRouter } from 'expo-router';
import type { ComponentProps } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { displayTitle, type ItemSelection } from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { useAddPhotos } from '../upload/use-add-photos';

type HeaderItem = ReturnType<
  NonNullable<
    Extract<
      ComponentProps<typeof Stack.Screen>['options'],
      { unstable_headerRightItems?: unknown }
    >['unstable_headerRightItems']
  >
>[number];

const MENU_LABEL = 'More';

/**
 * An album's header, as Photos has it: a menu of what can be done, and Select beside it. While
 * selecting, the menu is for what's selected, and Select becomes a cross.
 *
 * The buttons are the system's own, so on iOS 26 a menu grows out of its button, and Select blurs
 * into the cross. `identifier` is what the system tells them apart by: the menu keeps its own, so it
 * stays put while what's in it changes.
 */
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
  const { adding, addPhotos } = useAddPhotos(album);

  const menu: HeaderItem = adding
    ? {
        type: 'custom',
        element: (
          <View style={styles.adding}>
            <ActivityIndicator />
          </View>
        ),
      }
    : {
        type: 'menu',
        identifier: 'menu',
        label: '',
        accessibilityLabel: MENU_LABEL,
        icon: { type: 'sfSymbol', name: 'ellipsis' },
        sharesBackground: false,
        menu: {
          // Otherwise it's a choice of one, and what was last tapped gets a checkmark.
          multiselectable: true,
          items: selection.active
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
        },
      };
  const select: HeaderItem = selection.active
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
          ? () => (canSelect ? [menu, select] : [menu])
          : undefined,
      }}
    />
  );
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
