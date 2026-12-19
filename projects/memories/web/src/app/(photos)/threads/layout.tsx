import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Threads · Memories' };

export default function ThreadsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
