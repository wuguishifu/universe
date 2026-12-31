import { LibraryItemViewer } from '../../../../modules/library/library-item-viewer';
import { parseLibraryView } from '../../../../modules/library/paths';

/** An item loaded directly (a link, or a refresh); from the grid, @modal shows it instead. */
export default async function LibraryItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ itemId }, query] = await Promise.all([params, searchParams]);
  const view = parseLibraryView(query);
  return <LibraryItemViewer itemId={itemId} view={view} mode="page" />;
}
