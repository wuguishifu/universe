import type { Metadata } from 'next';

import { AlbumLiveEvents } from '../../modules/album/album-live';
import { UploadProvider } from '../../modules/album/upload/upload-provider';
import { UploadTray } from '../../modules/album/upload/upload-tray';
import { JanktmServiceProvider } from '../../modules/janktm-service/janktm-service-provider';
import { AppHeader } from '../../modules/layout/app-header';

export const metadata: Metadata = { title: 'Album · Jank™' };

/**
 * Behind sign-in with a `janktm` grant (see proxy.ts). The album comes from janktm-service, kept
 * fresh by its live events. Uploads live here, above the album pages, so they keep going from page
 * to page.
 */
export default function AlbumLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <JanktmServiceProvider>
      <AlbumLiveEvents>
        <UploadProvider>
          <div className="min-h-dvh">
            <AppHeader section={{ label: 'Album', href: '/album' }} />
            {children}
            <UploadTray />
          </div>
        </UploadProvider>
      </AlbumLiveEvents>
    </JanktmServiceProvider>
  );
}
