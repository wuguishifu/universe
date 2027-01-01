import { useLocalSearchParams } from 'expo-router';

import { ItemViewer } from '../../../modules/library/item-viewer';
import { FAVORITES_LIST } from '../../../modules/library/timeline/viewed-list';

/** One of the user's favorites, over the others. */
export default function FavoriteItemScreen() {
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  return <ItemViewer own listName={FAVORITES_LIST} itemId={itemId} />;
}
