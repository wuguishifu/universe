import { useLocalSearchParams } from 'expo-router';

import { ItemViewer } from '../../../../modules/library/item-viewer';
import { albumList } from '../../../../modules/library/timeline/viewed-list';

/** One of an album's items, over the album. */
export default function AlbumItemScreen() {
  const { slug, itemId } = useLocalSearchParams<{
    slug: string;
    itemId: string;
  }>();
  return <ItemViewer listName={albumList(slug)} itemId={itemId} />;
}
