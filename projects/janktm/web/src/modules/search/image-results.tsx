import { Skeleton } from '@libs/web-ui';

import { loadImageSearch } from '../janktm-service/search';

import { ImageTile } from './image-tile';
import { NothingFound, SearchFailed } from './search-results';

const RESULT_LIMIT = 30;
/** Messages shown on each side of an image's message, in its dialog. */
const CONTEXT = 2;

const gridClassName = 'grid grid-cols-2 gap-2 sm:grid-cols-3';

/** Images closest to `q`, as a grid of thumbnails; each opens with its message. */
export async function ImageResults({
  q,
  channelId,
}: {
  q: string;
  channelId: string | undefined;
}) {
  const result = await loadImageSearch({
    q,
    channelId,
    limit: RESULT_LIMIT,
    context: CONTEXT,
  });
  if (!result.ok) return <SearchFailed message={result.message} />;
  if (result.hits.length === 0) return <NothingFound />;
  return (
    <ol className={gridClassName}>
      {result.hits.map((hit) => (
        <li key={hit.image.id}>
          <ImageTile hit={hit} />
        </li>
      ))}
    </ol>
  );
}

export function ImageResultsSkeleton() {
  return (
    <div className={gridClassName} aria-busy="true" aria-label="Searching">
      {Array.from({ length: 9 }, (_, index) => (
        <Skeleton key={index} className="aspect-square rounded-xl" />
      ))}
    </div>
  );
}
