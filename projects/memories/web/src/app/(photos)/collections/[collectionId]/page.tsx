import { CollectionPage } from '../../../../modules/collections/collection-page';
import { parsePage, type SearchParams } from '../../../../modules/paths';

/** A page of a collection's grid: `?page=` from 1. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ collectionId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ collectionId }, query] = await Promise.all([params, searchParams]);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      {/* Keyed, so one collection's selection isn't kept for the next. */}
      <CollectionPage
        key={collectionId}
        collectionId={collectionId}
        page={parsePage(query)}
      />
    </main>
  );
}
