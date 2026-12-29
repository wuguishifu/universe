import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Collections · Memories' };

export default function CollectionsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
