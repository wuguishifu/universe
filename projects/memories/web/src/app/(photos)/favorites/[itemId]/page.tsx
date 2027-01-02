import { LibraryItemViewer } from '../../../../modules/library/library-item-viewer';

/** A favorite loaded directly (a link, or a refresh); from the grid, @modal shows it instead. */
export default async function FavoritePage({
  params,
}: {
  params: Promise<{ itemId: string }>;
}) {
  const { itemId } = await params;
  return <LibraryItemViewer itemId={itemId} view="favorites" mode="page" />;
}
