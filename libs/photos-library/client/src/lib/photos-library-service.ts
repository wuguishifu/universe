'use client';

import { initContract } from '@ts-rest/core';
import { createContext, useContext } from 'react';

import {
  albumsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import type { ServiceClient } from './service';

const c = initContract();

/**
 * The routes the library calls, as every app's service has them (each mounts them under
 * `/api/albums`, `/api/items` and `/api/uploads`, with routes of its own beside them). Only its type
 * is used: an app passes a client for its own router, which has at least these.
 */
const photosLibraryRoutes = c.router(
  { albums: albumsRoutes, items: itemsRoutes, uploads: uploadsRoutes },
  { strictStatusCodes: true },
);

export type PhotosLibraryRouter = typeof photosLibraryRoutes;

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
