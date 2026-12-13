import { AlbumItems } from '../../../modules/album/album-items';

/** A page of an album's grid: `?page=` counts from 1. */
export default async function AlbumPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ slug }, { page }] = await Promise.all([params, searchParams]);
  const number = Number(typeof page === 'string' ? page : 1);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <AlbumItems
        slug={slug}
        page={Number.isSafeInteger(number) && number >= 1 ? number : 1}
      />
    </main>
  );
}
