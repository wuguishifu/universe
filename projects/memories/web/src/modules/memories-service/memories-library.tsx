'use client';

import type { ReactNode } from 'react';

import { useServiceClient } from '@libs/photos-library-client';
import { PhotosLibraryProvider } from '@libs/photos-library-web';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { MemoriesMark } from '../brand/mark';
import { ShareButton } from '../members/share-button';

import { MemoriesServiceContext } from './memories-service-context';

/**
 * memories-service for the browser, which calls it directly with the user's Convex token (the
 * service checks it, and the `memories` grant), under the photos library's pages
 * (`@libs/photos-library-web`), with Share in each album's header.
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
