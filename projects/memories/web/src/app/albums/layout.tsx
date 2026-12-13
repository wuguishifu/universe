import type { Metadata } from 'next';

import { UploadTray } from '@libs/photos-library-web';

import { AppHeader } from '../../modules/layout/app-header';
import { MemoriesLibrary } from '../../modules/memories-service/memories-library';

export const metadata: Metadata = { title: 'Albums · Memories' };

/**
 * Behind sign-in with a `memories` grant (see proxy.ts). The albums come from memories-service,
 * kept fresh by its live events: each person sees the ones they made or were added to. Uploads live
 * here, above the album pages, so they keep going from page to page.
 */
export default function AlbumsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <MemoriesLibrary>
      <div className="min-h-dvh">
        <AppHeader />
        {children}
        <UploadTray />
      </div>
    </MemoriesLibrary>
  );
}
