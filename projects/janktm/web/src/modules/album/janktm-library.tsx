'use client';

import type { ReactNode } from 'react';

import { useServiceClient } from '@libs/photos-library-client';
import { PhotosLibraryProvider } from '@libs/photos-library-web';
import { janktmRootRouter } from '@projects/janktm-contracts';

import { MonitorMark } from '../brand/logo';

/**
 * The photos library's pages (`@libs/photos-library-web`) on janktm-service, which the browser calls
 * directly with the user's Convex token (the service checks it, and the `janktm` grant).
 */
export function JanktmLibrary({ children }: { children: ReactNode }) {
  const service = useServiceClient(janktmRootRouter, janktmServiceUrl());
  return (
    <PhotosLibraryProvider
      service={service}
      basePath="/album"
      Mark={MonitorMark}
    >
      {children}
    </PhotosLibraryProvider>
  );
}

function janktmServiceUrl(): string {
  // Written out whole, so Next inlines it into the client bundle.
  const url = process.env.NEXT_PUBLIC_JANKTM_SERVICE_URL;
  if (!url) {
    throw new Error(
      'Missing NEXT_PUBLIC_JANKTM_SERVICE_URL environment variable',
    );
  }
  return url.replace(/\/+$/, '');
}
