import { LibraryItems } from '../../../modules/library/library-items';

/** The user's favorites, out of everything they uploaded. */
export default function FavoritesPage() {
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <LibraryItems view="favorites" />
    </main>
  );
}
