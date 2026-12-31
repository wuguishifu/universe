import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  formatCount,
  timelineMonths,
  useItemSelection,
} from '@libs/photos-library-client';
import { useLibraryTimeline } from '@projects/memories-client';

import { useHideBottomBar } from '../../../../modules/library/bottom-bar';
import { Pulse, TextSkeleton } from '../../../../modules/library/grid-skeleton';
import { LibraryHeader } from '../../../../modules/library/library-header';
import { SelectionToolbar } from '../../../../modules/library/selection-toolbar';
import { TimelineGrid } from '../../../../modules/library/timeline/timeline-grid';
import { LIBRARY_LIST } from '../../../../modules/library/timeline/viewed-list';
import { useAddSelected } from '../../../../modules/library/use-add-selected';
import { useDeleteSelected } from '../../../../modules/library/use-delete-selected';
import { useColors } from '../../../../modules/theme';
import { Button, Message } from '../../../../modules/ui/ui';
import { useAddPhotos } from '../../../../modules/upload/use-add-photos';

/**
 * Everything the user uploaded in a grid, by month, or only what's in no album: to open, or to select
 * and add to an album or delete.
 */
export default function LibraryScreen() {
  const colors = useColors();
  const router = useRouter();
  const [unfiled, setUnfiled] = useState(false);
  const source = useLibraryTimeline({ unfiled });
  // The grid's own query.
  const { data } = useQuery(timelineMonths(source));
  const total = data?.months.reduce((sum, { count }) => sum + count, 0);
  const selection = useItemSelection();
  useHideBottomBar(selection.active);

  const { adding, addPhotos } = useAddPhotos(null);
  const { deleting, confirmDelete } = useDeleteSelected(null, selection);
  const addSelected = useAddSelected(selection);
  const open = useCallback(
    (itemId: string) =>
      router.push({ pathname: '/library/[itemId]', params: { itemId } }),
    [router],
  );

  return (
    <>
      <LibraryHeader
        selection={selection}
        canSelect={!!total}
        unfiled={unfiled}
        onUnfiledChange={setUnfiled}
        adding={adding}
        onAddPhotos={() => void addPhotos()}
        onDelete={(from) => void confirmDelete(from)}
        onAddToAlbum={(from) => void addSelected(from)}
      />
      <TimelineGrid
        key={unfiled ? 'unfiled' : 'all'}
        name={LIBRARY_LIST}
        source={source}
        selection={selection}
        onOpen={open}
        header={
          <View style={styles.meta}>
            {total === undefined ? (
              <Pulse>
                <TextSkeleton sample="1,234 items" />
              </Pulse>
            ) : (
              <Text style={{ color: colors.muted }}>
                {unfiled && 'Not in an album · '}
                {formatCount(total, 'item')}
              </Text>
            )}
          </View>
        }
        empty={
          unfiled ? (
            <Message
              title="Everything is in an album"
              body="Anything you upload that isn't in an album shows up here."
              action={
                <Button
                  title="See everything"
                  onPress={() => setUnfiled(false)}
                />
              }
            />
          ) : (
            <Message
              title="Nothing here yet"
              body="Upload photos and videos here, then add them to albums whenever you like. Only you can see your library."
              action={
                <Button
                  title="Add photos"
                  pending={adding}
                  onPress={() => void addPhotos()}
                />
              }
            />
          )
        }
      />
      {selection.active && (
        <SelectionToolbar
          count={selection.items.length}
          deleting={deleting}
          onDelete={(from) => void confirmDelete(from)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  meta: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
