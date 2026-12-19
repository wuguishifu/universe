/** `modal` shows an item over the thread when it's opened from it (see @modal/(.)[itemId]). */
export default function ThreadLayout({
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
