'use client';

import { createContext, useContext } from 'react';

import type {
  albumsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import type { ServiceClient } from './service';

/**
 * The routes the library calls, as every app's service has them (each mounts them under
 * `/api/albums`, `/api/items` and `/api/uploads`, with routes of its own beside them). An app passes
 * a client for its own router, which has at least these.
 */
export type PhotosLibraryRouter = {
  albums: typeof albumsRoutes;
  items: typeof itemsRoutes;
  uploads: typeof uploadsRoutes;
};

export type PhotosLibraryService = ServiceClient<PhotosLibraryRouter>;

/**
 * The app's service, for the library's queries (`album-queries.ts`). Each platform's provider puts
 * it here, under a `QueryClientProvider`.
 */
export const PhotosLibraryServiceContext =
  createContext<PhotosLibraryService | null>(null);

export function usePhotosLibraryService(): PhotosLibraryService {
  const service = useContext(PhotosLibraryServiceContext);
  if (!service) {
    throw new Error(
      'usePhotosLibraryService needs a PhotosLibraryServiceContext above it',
    );
  }
  return service;
}
