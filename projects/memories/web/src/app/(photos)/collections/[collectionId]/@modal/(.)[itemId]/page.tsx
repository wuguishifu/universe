import { CollectionItemViewer } from '../../../../../../modules/collections/collection-item-viewer';

/** An item opened from the collection's grid, which stays rendered underneath. */
export default async function ItemModal({
  params,
}: {
  params: Promise<{ collectionId: string; itemId: string }>;
}) {
  const { collectionId, itemId } = await params;
  return (
    <CollectionItemViewer
      collectionId={collectionId}
      itemId={itemId}
      mode="modal"
    />
  );
}
