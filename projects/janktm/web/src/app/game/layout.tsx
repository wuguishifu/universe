import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Game Night · Jank™',
  description: 'Score tracking for game night',
};

export default function GameLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 pt-6 pb-24">{children}</main>
  );
}
