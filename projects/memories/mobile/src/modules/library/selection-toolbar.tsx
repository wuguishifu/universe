import { Stack } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { formatCount } from '@libs/photos-library-client';

import { useColors } from '../theme';

import type { FavoriteSelected } from './use-favorite-selected';

/** How many items are selected, and marking or deleting them, in the system's bottom bar, as Photos has. */
export function SelectionToolbar({
  count,
  deleting,
  onDelete,
  favoriting,
}: {
  count: number;
  deleting: boolean;
  /** Given the label of the button it's asked from. */
  onDelete: (from: string) => void;
  favoriting: FavoriteSelected;
}) {
  const colors = useColors();
  const label =
    count === 0 ? 'Select Items' : `${formatCount(count, 'Item')} Selected`;
  return (
    <Stack.Toolbar>
      {favoriting.saving ? (
        <Working />
      ) : (
        <Stack.Toolbar.Button
          icon={favoriting.label === 'Favorite' ? 'heart' : 'heart.slash'}
          accessibilityLabel={favoriting.label}
          disabled={count === 0 || !favoriting.ready}
          onPress={() => void favoriting.run(favoriting.label)}
        />
      )}
      <Stack.Toolbar.Spacer />
      <Stack.Toolbar.View hidesSharedBackground>
        {/* Labelled itself: to find a label for the text alone, React Native asks the views above it, and
            the system's bar asks its text for one, without end. */}
        <View accessible accessibilityLabel={label} style={styles.count}>
          <Text style={[styles.countText, { color: colors.text }]}>
            {label}
          </Text>
        </View>
      </Stack.Toolbar.View>
      <Stack.Toolbar.Spacer />
      {deleting ? (
        <Working />
      ) : (
        <Stack.Toolbar.Button
          icon="trash"
          accessibilityLabel={DELETE_LABEL}
          disabled={count === 0}
          onPress={() => onDelete(DELETE_LABEL)}
        />
      )}
    </Stack.Toolbar>
  );
}

/** In a button's place while what it does is on its way. */
function Working() {
  return (
    <Stack.Toolbar.View>
      <View style={styles.working}>
        <ActivityIndicator />
      </View>
    </Stack.Toolbar.View>
  );
}

const BUTTON_SIZE = 44;
const DELETE_LABEL = 'Delete';

const styles = StyleSheet.create({
  count: {
    width: 200,
    height: BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    fontSize: 17,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  // As big as the button it stands in for.
  working: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
