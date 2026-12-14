import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { AppState } from 'react-native';

import {
  createServiceQueryClient,
  PhotosLibraryServiceContext,
  useServiceClient,
} from '@libs/photos-library-client';
import { MemoriesServiceContext } from '@projects/memories-client';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { env } from '../env';

// TanStack Query's "window focus" is the app coming to the front.
focusManager.setEventListener((setFocused) => {
  const subscription = AppState.addEventListener('change', (state) =>
    setFocused(state === 'active'),
  );
  return () => subscription.remove();
});

/**
 * Without live events, what's shown is a while old: a screen that opens refetches what it shows once
 * it's this old, and so does coming back to the app. Pull to refresh refetches at once.
 */
const STALE_AFTER_MS = 30_000;

/**
 * memories-service, called directly with the user's Convex token (the service checks it, and the
 * `memories` grant), for the library's queries (`@libs/photos-library-client`) and memories' own
 * (`@projects/memories-client`: members). Lives in the
 * signed-in screens' layout, so signing out drops the cache with them.
 */
export function MemoriesLibrary({ children }: { children: ReactNode }) {
  const service = useServiceClient(memoriesRootRouter, env.memoriesServiceUrl);
  const [queryClient] = useState(() =>
    createServiceQueryClient({
      staleTime: STALE_AFTER_MS,
      refetchOnWindowFocus: true,
    }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <PhotosLibraryServiceContext.Provider value={service}>
        <MemoriesServiceContext.Provider value={service}>
          {children}
        </MemoriesServiceContext.Provider>
      </PhotosLibraryServiceContext.Provider>
    </QueryClientProvider>
  );
}
