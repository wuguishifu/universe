import { AlbumItemViewer } from '../../../../../../modules/albums/album-item-viewer';
import { parseAlbumQuery } from '../../../../../../modules/albums/paths';
import type { SearchParams } from '../../../../../../modules/paths';

/** An item opened from the album's grid, which stays rendered underneath. */
export default async function ItemModal({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; itemId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ slug, itemId }, query] = await Promise.all([params, searchParams]);
  const { all } = parseAlbumQuery(query);
  return <AlbumItemViewer slug={slug} itemId={itemId} all={all} mode="modal" />;
}
