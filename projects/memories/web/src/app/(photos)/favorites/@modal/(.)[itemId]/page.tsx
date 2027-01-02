import { LibraryItemViewer } from '../../../../../modules/library/library-item-viewer';

/** A favorite opened from the grid, which stays rendered underneath. */
export default async function FavoriteModal({
  params,
}: {
  params: Promise<{ itemId: string }>;
}) {
  const { itemId } = await params;
  return <LibraryItemViewer itemId={itemId} view="favorites" mode="modal" />;
}
