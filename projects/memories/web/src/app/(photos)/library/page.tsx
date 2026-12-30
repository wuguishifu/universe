import { LibraryItems } from '../../../modules/library/library-items';
import { parseLibraryQuery } from '../../../modules/library/paths';

/** Everything the user uploaded: `?unfiled=1` for only what's in no album. */
export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { unfiled } = parseLibraryQuery(await searchParams);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <LibraryItems unfiled={unfiled} />
    </main>
  );
}
