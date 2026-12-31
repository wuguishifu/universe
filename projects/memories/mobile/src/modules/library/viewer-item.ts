import { createContext, useContext } from 'react';

import { useAlbumItem } from '@libs/photos-library-client';
import { useLibraryItem } from '@projects/memories-client';

/**
 * Whether what the viewer goes through is the user's own items, wherever they are. An item in no album
 * can only be read as one of those.
 */
export const OwnItemsContext = createContext(false);

/** An item of the viewer's, with all its media, or null when it's gone. */
export function useViewerItem(itemId: string) {
  const own = useContext(OwnItemsContext);
  const ownItem = useLibraryItem(itemId, { unfiled: false, enabled: own });
  const albumItem = useAlbumItem(itemId, undefined, { enabled: !own });
  return own ? ownItem : albumItem;
}
