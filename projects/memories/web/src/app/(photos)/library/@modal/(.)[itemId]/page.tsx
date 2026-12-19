import { LibraryItemViewer } from '../../../../../modules/library/library-item-viewer';
import { parseLibraryQuery } from '../../../../../modules/library/paths';

/** An item opened from the library's grid, which stays rendered underneath. */
export default async function LibraryItemModal({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ itemId }, query] = await Promise.all([params, searchParams]);
  const { unfiled } = parseLibraryQuery(query);
  return <LibraryItemViewer itemId={itemId} unfiled={unfiled} mode="modal" />;
}
