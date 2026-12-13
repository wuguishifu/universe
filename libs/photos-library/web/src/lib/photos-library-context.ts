'use client';

import { initContract } from '@ts-rest/core';
import type { ComponentType, ReactNode } from 'react';
import { createContext, useContext } from 'react';

import {
  type Album,
  albumsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import type { ServiceClient } from './service/service';

const c = initContract();

/**
 * The routes the library's pages call, as every app's service has them (each mounts them under
 * `/api/albums`, `/api/items` and `/api/uploads`, with routes of its own beside them). Only its type
 * is used: an app passes a client for its own router, which has at least these.
 */
const photosLibraryRoutes = c.router(
  { albums: albumsRoutes, items: itemsRoutes, uploads: uploadsRoutes },
  { strictStatusCodes: true },
);

export type PhotosLibraryRouter = typeof photosLibraryRoutes;

export type PhotosLibraryConfig = {
  /** The app's service, from `useServiceClient` with its own router. */
  service: ServiceClient<PhotosLibraryRouter>;
  /** Where the album list is, e.g. `/album`: an album is `<basePath>/<slug>`. */
  basePath: string;
  /** The app's mark, for empty states and albums without a cover. Strokes with `currentColor`. */
  Mark: ComponentType<{ className?: string }>;
  /** More buttons for an album's header, before its date and Upload. */
  albumActions?: (album: Album) => ReactNode;
};

export const PhotosLibraryContext = createContext<PhotosLibraryConfig | null>(
  null,
);

export function usePhotosLibrary(): PhotosLibraryConfig {
  const config = useContext(PhotosLibraryContext);
  if (!config) {
    throw new Error('usePhotosLibrary needs a PhotosLibraryProvider above it');
  }
  return config;
}
