import type { Metadata } from 'next';
import Link from 'next/link';

import { AccountMenu } from '../../modules/account/account-menu';
import { UploadProvider } from '../../modules/album/upload/upload-provider';
import { UploadTray } from '../../modules/album/upload/upload-tray';
import { Wordmark } from '../../modules/brand/logo';

export const metadata: Metadata = { title: 'Album · Jank™' };

/**
 * Behind sign-in with a `janktm` grant (see proxy.ts). Uploads live here, above the album pages,
 * so they keep going from page to page.
 */
export default function AlbumLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <UploadProvider>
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
        <UploadTray />
      </div>
    </UploadProvider>
  );
}
