'use client';

import type { ReactNode } from 'react';

import { useServiceClient } from '@libs/photos-library-client';
import { PhotosLibraryProvider } from '@libs/photos-library-web';
import { MemoriesServiceContext } from '@projects/memories-client';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { MemoriesMark } from '../brand/mark';
import { DeleteItemsButton } from '../items/delete-items-button';
import { MoveItemsButton } from '../items/move-items-button';
import { ShareButton } from '../members/share-button';

/**
 * memories-service for the browser, which calls it directly with the user's Convex token (the
 * service checks it, and the `memories` grant), under the photos library's pages
 * (`@libs/photos-library-web`), with Share in each album's header, and Move and Delete for selected
 * items.
 */
export function MemoriesLibrary({ children }: { children: ReactNode }) {
  const service = useServiceClient(memoriesRootRouter, memoriesServiceUrl());
  return (
    <MemoriesServiceContext.Provider value={service}>
      <PhotosLibraryProvider
        service={service}
        basePath="/albums"
        Mark={MemoriesMark}
        albumActions={(album) => <ShareButton album={album} />}
        selectionActions={(selected) => (
          <>
            <MoveItemsButton {...selected} />
            <DeleteItemsButton {...selected} />
          </>
        )}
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
