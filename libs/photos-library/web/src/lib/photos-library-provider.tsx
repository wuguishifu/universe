'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';

import {
  createServiceQueryClient,
  PhotosLibraryServiceContext,
} from '@libs/photos-library-client';

import { AlbumLiveEvents } from './album-live';
import {
  type PhotosLibraryConfig,
  PhotosLibraryContext,
} from './photos-library-context';
import { UploadProvider } from './upload/upload-provider';

/**
 * Everything the library's pages need, for a layout above them: the app's service and a
 * QueryClient for it, one stream of live events, and the upload queue, which lives here so uploads
 * keep going from page to page. Put the upload tray (`UploadTray`) inside it.
 */
export function PhotosLibraryProvider({
  children,
  ...config
}: PhotosLibraryConfig & { children: ReactNode }) {
  const [queryClient] = useState(createServiceQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <PhotosLibraryServiceContext.Provider value={config.service}>
        <PhotosLibraryContext.Provider value={config}>
          <AlbumLiveEvents>
            <UploadProvider>{children}</UploadProvider>
          </AlbumLiveEvents>
        </PhotosLibraryContext.Provider>
      </PhotosLibraryServiceContext.Provider>
    </QueryClientProvider>
  );
}
