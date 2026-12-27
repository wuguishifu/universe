'use client';

import type { ComponentType, ReactNode } from 'react';
import { createContext, useContext } from 'react';

import type { PhotosLibraryService } from '@libs/photos-library-client';
import type { Album, AlbumItemSummary } from '@libs/photos-library-contracts';

/** What's selected in an album's grid, for an app's `selectionActions`. */
export type SelectedItems = {
  album: Album;
  /** At least one, from any of the album's pages. */
  items: AlbumItemSummary[];
  /** Call once some have left the album, with how many: it stops selecting. */
  onRemoved: (count: number) => void;
};

/** An album's page, for an app's `albumActions`. */
export type AlbumPage = {
  /**
   * Say so before deleting or leaving the album, and take it back if that fails: until the next page
   * shows, this one then waits instead of saying there's no album.
   */
  setLeaving: (leaving: boolean) => void;
};

export type PhotosLibraryConfig = {
  /** The app's service, from `useServiceClient` with its own router. */
  service: PhotosLibraryService;
  /** Where the album list is, e.g. `/album`: an album is `<basePath>/<slug>`. */
  basePath: string;
  /**
   * Where the app has other pages under the same provider, e.g. `/library`: going to them doesn't
   * stop uploads either.
   */
  otherPaths?: readonly string[];
  /** The app's mark, for empty states and albums without a cover. Strokes with `currentColor`. */
  Mark: ComponentType<{ className?: string }>;
  /** More buttons for an album's header, before its date and Upload. */
  albumActions?: (album: Album, page: AlbumPage) => ReactNode;
  /** Buttons for what can be done with selected items. Without it items can't be selected. */
  selectionActions?: (selected: SelectedItems) => ReactNode;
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
