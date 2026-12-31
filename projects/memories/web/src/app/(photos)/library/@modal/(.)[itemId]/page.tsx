import { LibraryItemViewer } from '../../../../../modules/library/library-item-viewer';
import { parseLibraryView } from '../../../../../modules/library/paths';

/** An item opened from the library's grid, which stays rendered underneath. */
export default async function LibraryItemModal({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ itemId }, query] = await Promise.all([params, searchParams]);
  const view = parseLibraryView(query);
  return <LibraryItemViewer itemId={itemId} view={view} mode="modal" />;
}
