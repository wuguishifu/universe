import type { Metadata } from 'next';
import Link from 'next/link';

import { AccountMenu } from '../../modules/account/account-menu';
import { Wordmark } from '../../modules/brand/logo';

export const metadata: Metadata = { title: 'Album · Jank™' };

/** Behind sign-in with a `janktm` grant (see proxy.ts). */
export default function AlbumLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Wordmark className="text-2xl" />
          </Link>
          <span className="text-muted-foreground/60">/</span>
          <Link
            href="/album"
            className="font-display text-lg font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Album
          </Link>
          <div className="ml-auto">
            <AccountMenu />
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
