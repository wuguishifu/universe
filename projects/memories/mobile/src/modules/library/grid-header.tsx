import { Stack } from 'expo-router';

import type { ItemSelection } from '@libs/photos-library-client';

import type { HeaderItem } from './header-items';

/** The header of a grid that was opened from a list: Back, its title, and its buttons, over the grid. */
export function GridHeader({
  title = '',
  selection,
  buttons = [],
}: {
  /** Missing until it's loaded: there's only Back. */
  title?: string;
  selection?: ItemSelection;
  buttons?: HeaderItem[];
}) {
  const selecting = selection?.active ?? false;
  return (
    <Stack.Screen
      options={{
        headerTransparent: true,
        title,
        headerBackButtonDisplayMode: 'minimal',
        // Going back would lose what's selected.
        headerBackVisible: !selecting,
        gestureEnabled: !selecting,
        unstable_headerRightItems: () => buttons,
      }}
    />
  );
}
