import { AlbumItems } from '@libs/photos-library-web';

/** An album's grid. */
export default async function AlbumPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <AlbumItems slug={slug} />
    </main>
  );
}
