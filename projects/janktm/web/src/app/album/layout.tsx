import type { Metadata } from 'next';

import { UploadTray } from '@libs/photos-library-web';

import { JanktmLibrary } from '../../modules/album/janktm-library';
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
    <JanktmLibrary>
      <div className="min-h-dvh">
        <AppHeader section={{ label: 'Album', href: '/album' }} />
        {children}
        <UploadTray />
      </div>
    </JanktmLibrary>
  );
}
