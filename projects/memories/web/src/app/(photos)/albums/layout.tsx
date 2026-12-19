import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Albums · Memories' };

export default function AlbumsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
