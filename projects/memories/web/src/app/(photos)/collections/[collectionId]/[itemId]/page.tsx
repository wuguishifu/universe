import { CollectionItemViewer } from '../../../../../modules/collections/collection-item-viewer';

/** An item loaded directly (a shared link, or a refresh); from the grid, @modal shows it instead. */
export default async function ItemPage({
  params,
}: {
  params: Promise<{ collectionId: string; itemId: string }>;
}) {
  const { collectionId, itemId } = await params;
  return (
    <CollectionItemViewer
      collectionId={collectionId}
      itemId={itemId}
      mode="page"
    />
  );
}
