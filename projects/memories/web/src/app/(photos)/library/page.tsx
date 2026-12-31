import { LibraryItems } from '../../../modules/library/library-items';
import { parseLibraryView } from '../../../modules/library/paths';

/**
 * Everything the user uploaded: `?favorites=1` for only their favorites, `?unfiled=1` for only what's in
 * no album.
 */
export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const view = parseLibraryView(await searchParams);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <LibraryItems view={view} />
    </main>
  );
}
