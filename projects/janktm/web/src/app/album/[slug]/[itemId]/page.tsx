import { ItemViewer } from '../../../../modules/album/item-viewer';

/** An item loaded directly (a shared link, or a refresh); from the grid, @modal shows it instead. */
export default async function ItemPage({
  params,
}: {
  params: Promise<{ slug: string; itemId: string }>;
}) {
  const { slug, itemId } = await params;
  return <ItemViewer slug={slug} itemId={itemId} mode="page" />;
}
