'use client';

import type { ReactNode } from 'react';

import { useServiceClient } from '@libs/photos-library-client';
import { PhotosLibraryProvider } from '@libs/photos-library-web';
import { MemoriesServiceContext } from '@projects/memories-client';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { DeleteAlbumButton } from '../albums/delete-album-button';
import { ALBUMS_PATH } from '../albums/paths';
import { MemoriesMark } from '../brand/mark';
import { COLLECTIONS_PATH } from '../collections/paths';
import { FAVORITES_PATH, LIBRARY_PATH } from '../library/paths';
import { ShareButton } from '../members/share-button';

/**
 * memories-service for the browser, which calls it directly with the user's Convex token (the
 * service checks it, and the `memories` grant), under the photos library's pages
 * (`@libs/photos-library-web`), with Share and Delete in each album's header, and
 * collections to upload into.
 */
export function MemoriesLibrary({ children }: { children: ReactNode }) {
  const service = useServiceClient(memoriesRootRouter, memoriesServiceUrl());
  return (
    <MemoriesServiceContext.Provider value={service}>
      <PhotosLibraryProvider
        service={service}
        basePath={ALBUMS_PATH}
        otherPaths={[LIBRARY_PATH, FAVORITES_PATH, COLLECTIONS_PATH]}
        Mark={MemoriesMark}
        albumActions={(album, { setLeaving }) => (
          <>
            <ShareButton album={album} />
            <DeleteAlbumButton album={album} setLeaving={setLeaving} />
          </>
        )}
        startPartUpload={(collectionId, body) =>
          service.client.collections.startUpload({
            params: { collectionId },
            body,
          })
        }
      >
        {children}
      </PhotosLibraryProvider>
    </MemoriesServiceContext.Provider>
  );
}

function memoriesServiceUrl(): string {
  // Written out whole, so Next inlines it into the client bundle.
  const url = process.env.NEXT_PUBLIC_MEMORIES_SERVICE_URL;
  if (!url) {
    throw new Error(
      'Missing NEXT_PUBLIC_MEMORIES_SERVICE_URL environment variable',
    );
  }
  return url.replace(/\/+$/, '');
}
