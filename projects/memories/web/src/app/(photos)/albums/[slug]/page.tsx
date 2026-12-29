import { AlbumPage } from '../../../../modules/albums/album-page';
import { parseAlbumQuery } from '../../../../modules/albums/paths';
import type { SearchParams } from '../../../../modules/paths';

/** An album's grid: `?all=1` for every item by itself, and `?page=` from 1. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <AlbumPage slug={slug} {...parseAlbumQuery(query)} />
    </main>
  );
}
