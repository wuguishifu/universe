import { useLocalSearchParams } from 'expo-router';

import { ItemViewer } from '../../../../modules/library/item-viewer';
import { collectionList } from '../../../../modules/library/timeline/viewed-list';

/** One of a collection's items, over the collection. */
export default function CollectionItemScreen() {
  const { collectionId, itemId } = useLocalSearchParams<{
    collectionId: string;
    itemId: string;
  }>();
  return <ItemViewer listName={collectionList(collectionId)} itemId={itemId} />;
}
