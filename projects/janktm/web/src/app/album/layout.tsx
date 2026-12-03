import type { Metadata } from 'next';

import { UploadProvider } from '../../modules/album/upload/upload-provider';
import { UploadTray } from '../../modules/album/upload/upload-tray';
import { AppHeader } from '../../modules/layout/app-header';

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
        <AppHeader section={{ label: 'Album', href: '/album' }} />
        {children}
        <UploadTray />
      </div>
    </UploadProvider>
  );
}
