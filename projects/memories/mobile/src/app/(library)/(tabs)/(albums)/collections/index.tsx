import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
} from 'react-native';

import { useCollectionPages } from '@projects/memories-client';

import { describeLoadError } from '../../../../../modules/library/album-errors';
import { CollectionCard } from '../../../../../modules/library/collection-card';
import {
  CARD_COLUMNS,
  cardListStyles,
  CardSkeletons,
  useCardWidth,
} from '../../../../../modules/library/cover-card';
import { usePullToRefresh } from '../../../../../modules/library/use-pull-to-refresh';
import { Button, Message } from '../../../../../modules/ui/ui';
import { useUploadTrayInset } from '../../../../../modules/upload/upload-tray';

/** The collections in every album someone can see, newest first. */
export default function CollectionsScreen() {
  const {
    data,
    error,
    isPending,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useCollectionPages();
  const cardWidth = useCardWidth();
  const pull = usePullToRefresh(refetch);
  const trayInset = useUploadTrayInset();

  let empty = (
    <Message
      title="No collections yet"
      body="Collections are named parts of an album. Make one on the web: select some of an album’s photos, and choose Group."
    />
  );
  if (isPending) {
    empty = <CardSkeletons lines={2} />;
  } else if (!data) {
    empty = (
      <Message
        title="Couldn't load your collections"
        body={describeLoadError(error)}
        action={<Button title="Try again" onPress={() => void refetch()} />}
      />
    );
  }

  let footer;
  if (isFetchingNextPage) {
    footer = <ActivityIndicator style={styles.more} />;
  } else if (isFetchNextPageError) {
    footer = (
      <Button
        variant="plain"
        title="Some didn’t load. Try again"
        onPress={() => void fetchNextPage()}
      />
    );
  }

  return (
    <FlatList
      data={data?.collections}
      keyExtractor={({ id }) => id}
      numColumns={CARD_COLUMNS}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[
        cardListStyles.content,
        { paddingBottom: cardListStyles.content.padding + trayInset },
      ]}
      columnWrapperStyle={cardListStyles.row}
      refreshControl={<RefreshControl {...pull} />}
      renderItem={({ item }) => (
        <CollectionCard collection={item} width={cardWidth} />
      )}
      onEndReachedThreshold={1}
      onEndReached={() => {
        // One that failed waits to be asked for again.
        if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) {
          void fetchNextPage();
        }
      }}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
    />
  );
}

const styles = StyleSheet.create({
  more: { paddingVertical: 16 },
});
