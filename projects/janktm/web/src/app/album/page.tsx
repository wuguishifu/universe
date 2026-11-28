import { AlbumList } from '../../modules/album/album-list';

/** Behind sign-in (see proxy.ts). */
export default function AlbumIndexPage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <AlbumList />
    </main>
  );
}
