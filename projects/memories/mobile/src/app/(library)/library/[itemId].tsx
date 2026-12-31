import { useLocalSearchParams } from 'expo-router';

import { ItemViewer } from '../../../modules/library/item-viewer';
import { LIBRARY_LIST } from '../../../modules/library/timeline/viewed-list';

/** One of the user's own items, over their library. */
export default function LibraryItemScreen() {
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  return <ItemViewer own listName={LIBRARY_LIST} itemId={itemId} />;
}
