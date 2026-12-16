import { Stack } from 'expo-router';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import type { ItemSelection } from '@libs/photos-library-client';
import {
  describeDeleteError,
  describeDeletion,
  useDeleteItems,
} from '@projects/memories-client';

import { useColors } from '../theme';

/** What to do with the selected items, in the system's bottom bar, as Photos has. */
export function SelectionToolbar({
  albumId,
  selection,
}: {
  albumId: string;
  selection: ItemSelection;
}) {
  const colors = useColors();
  const deleteItems = useDeleteItems(albumId);

  const remove = async (itemIds: string[]) => {
    try {
      await deleteItems.mutateAsync(itemIds);
      selection.end();
    } catch (error) {
      Alert.alert("Couldn't delete them", describeDeleteError(error));
    }
  };

  const confirm = () => {
    const { itemIds, title, body } = describeDeletion(selection.items);
    Alert.alert(
      title,
      body,
      itemIds.length === 0
        ? [{ text: 'OK' }]
        : [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: () => void remove(itemIds),
            },
          ],
    );
  };

  return (
    <Stack.Toolbar>
      <Stack.Toolbar.Spacer />
      {deleteItems.isPending ? (
        <Stack.Toolbar.View>
          <View style={styles.pending}>
            <ActivityIndicator />
          </View>
        </Stack.Toolbar.View>
      ) : (
        <Stack.Toolbar.Button
          icon="trash"
          accessibilityLabel="Delete"
          tintColor={colors.danger}
          disabled={selection.items.length === 0}
          onPress={confirm}
        />
      )}
    </Stack.Toolbar>
  );
}

const styles = StyleSheet.create({
  // As big as the button it stands in for.
  pending: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
