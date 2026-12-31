import { Stack } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { formatCount } from '@libs/photos-library-client';

import { useColors } from '../theme';

/** How many items are selected, and deleting them, in the system's bottom bar, as Photos has. */
export function SelectionToolbar({
  count,
  deleting,
  onDelete,
}: {
  count: number;
  deleting: boolean;
  /** Given the label of the button it's asked from. */
  onDelete: (from: string) => void;
}) {
  const colors = useColors();
  const label =
    count === 0 ? 'Select Items' : `${formatCount(count, 'Item')} Selected`;
  return (
    <Stack.Toolbar>
      {/* As wide as the button across from it, so the count is centered. */}
      <Stack.Toolbar.Spacer width={BUTTON_SIZE} />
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
        <Stack.Toolbar.View>
          <View style={styles.deleting}>
            <ActivityIndicator />
          </View>
        </Stack.Toolbar.View>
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
  deleting: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
