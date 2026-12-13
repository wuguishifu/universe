'use client';

import type { ComponentType, ReactNode } from 'react';
import { createContext, useContext } from 'react';

import type { PhotosLibraryService } from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

export type PhotosLibraryConfig = {
  /** The app's service, from `useServiceClient` with its own router. */
  service: PhotosLibraryService;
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
