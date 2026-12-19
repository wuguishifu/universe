import { LibraryItemViewer } from '../../../../modules/library/library-item-viewer';
import { parseLibraryQuery } from '../../../../modules/library/paths';

/** An item loaded directly (a link, or a refresh); from the grid, @modal shows it instead. */
export default async function LibraryItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ itemId }, query] = await Promise.all([params, searchParams]);
  const { unfiled } = parseLibraryQuery(query);
  return <LibraryItemViewer itemId={itemId} unfiled={unfiled} mode="page" />;
}
