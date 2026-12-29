import { CollectionList } from '../../../modules/collections/collection-list';
import { parsePage, type SearchParams } from '../../../modules/paths';

/** Every collection the user can see: `?page=` from 1. */
export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const page = parsePage(await searchParams);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="mb-8 font-display text-3xl font-semibold tracking-tight">
        Collections
      </h1>
      <CollectionList page={page} />
    </main>
  );
}
