import { CollectionPage } from '../../../../modules/collections/collection-page';

/** A collection's grid. */
export default async function Page({
  params,
}: {
  params: Promise<{ collectionId: string }>;
}) {
  const { collectionId } = await params;
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      {/* Keyed, so one collection's selection isn't kept for the next. */}
      <CollectionPage key={collectionId} collectionId={collectionId} />
    </main>
  );
}
