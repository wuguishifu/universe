'use client';

import { createContext, useContext } from 'react';

import type { ServiceClient } from '@libs/photos-library-client';
import type { memoriesRootRouter } from '@projects/memories-contracts';

export type MemoriesService = ServiceClient<typeof memoriesRootRouter>;

export const MemoriesServiceContext = createContext<MemoriesService | null>(
  null,
);

/**
 * memories-service with its own routes (members), for what the library doesn't cover. Each app
 * provides it beside the library's service (the same client).
 */
export function useMemoriesService(): MemoriesService {
  const service = useContext(MemoriesServiceContext);
  if (!service) {
    throw new Error('useMemoriesService needs a MemoriesLibrary above it');
  }
  return service;
}
