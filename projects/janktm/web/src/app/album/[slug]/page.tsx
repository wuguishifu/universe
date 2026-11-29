import { AlbumDuplicates } from '../../../modules/album/album-duplicates';
import { AlbumItems } from '../../../modules/album/album-items';

/**
 * An album's grid, or with `?view=duplicates` its duplicates to review. That's a view rather than
 * its own `/album/[slug]/duplicates` route because `@modal/(.)[itemId]` would intercept that path
 * as an item.
 */
export default async function AlbumPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const [{ slug }, { view }] = await Promise.all([params, searchParams]);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      {view === 'duplicates' ? (
        <AlbumDuplicates slug={slug} />
      ) : (
        <AlbumItems slug={slug} />
      )}
    </main>
  );
}
