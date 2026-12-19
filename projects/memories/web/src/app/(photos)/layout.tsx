import { UploadTray } from '@libs/photos-library-web';

import { AppHeader } from '../../modules/layout/app-header';
import { MemoriesLibrary } from '../../modules/memories-service/memories-library';

/**
 * Behind sign-in with a `memories` grant (see proxy.ts). Everything comes from memories-service, kept
 * fresh by its live events: each person sees the albums they made or were added to, and their own
 * library. Uploads live here, above both, so they keep going from page to page.
 */
export default function PhotosLayout({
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
