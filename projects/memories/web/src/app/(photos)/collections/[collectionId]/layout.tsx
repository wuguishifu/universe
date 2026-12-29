/** `modal` shows an item over the grid when it's opened from the grid (see @modal/(.)[itemId]). */
export default function CollectionLayout({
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
