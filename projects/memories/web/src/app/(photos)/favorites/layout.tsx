import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Favorites · Memories' };

/** `modal` shows an item over the grid when it's opened from the grid (see @modal/(.)[itemId]). */
export default function FavoritesLayout({
  children,
  modal,
}: Readonly<{ children: React.ReactNode; modal: React.ReactNode }>) {
  return (
    <>
      {children}
      {modal}
    </>
  );
}
