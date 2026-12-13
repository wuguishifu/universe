import { AlbumList, NewAlbumButton } from '@libs/photos-library-web';

/** Behind sign-in (see proxy.ts). */
export default function AlbumIndexPage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-8 flex items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          Albums
        </h1>
        <NewAlbumButton />
      </div>
      <AlbumList />
    </main>
  );
}
