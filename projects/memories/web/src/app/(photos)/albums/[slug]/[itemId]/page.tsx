import { AlbumItemViewer } from '../../../../../modules/albums/album-item-viewer';
import { parseAlbumQuery } from '../../../../../modules/albums/paths';
import type { SearchParams } from '../../../../../modules/paths';

/** An item loaded directly (a shared link, or a refresh); from the grid, @modal shows it instead. */
export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; itemId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ slug, itemId }, query] = await Promise.all([params, searchParams]);
  const { all } = parseAlbumQuery(query);
  return <AlbumItemViewer slug={slug} itemId={itemId} all={all} mode="page" />;
}
