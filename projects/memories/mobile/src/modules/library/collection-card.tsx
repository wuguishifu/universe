import {
  displayTitle,
  formatCount,
  formatDateRange,
} from '@libs/photos-library-client';
import type { Collection } from '@projects/memories-contracts';

import { CollectionCovers } from './collection-covers';
import { CoverCard } from './cover-card';

/** A collection in the list of them: its covers, name, album and dates. */
export function CollectionCard({
  collection,
  width,
}: {
  collection: Collection;
  width: number;
}) {
  const { id, title, album, itemCount, startAt, endAt } = collection;
  return (
    <CoverCard
      href={{
        pathname: '/collections/[collectionId]',
        params: { collectionId: id },
      }}
      width={width}
      cover={<CollectionCovers collection={collection} />}
      title={title}
      lines={[
        displayTitle(album.title),
        itemCount === 0
          ? 'Nothing here yet'
          : (formatDateRange(startAt, endAt) ?? formatCount(itemCount, 'item')),
      ]}
    />
  );
}
