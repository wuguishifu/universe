'use client';

import type { QueryKey } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';

import { useLiveQueryInvalidation } from '@libs/live-events-web';
import { PHOTOS_LIBRARY_LIVE_TOPICS } from '@libs/photos-library-contracts';

import { albumKeys } from './album-queries';
import { usePhotosLibrary } from './photos-library-context';

const WatchAlbumContext = createContext<(albumId: string | null) => void>(
  () => undefined,
);

/**
 * One stream of live events for every album page: changes to the album list, to the album on
 * screen, and to the user's own uploads. Each invalidates the queries it covers, and every
 * reconnect invalidates them all, since events sent while it was down are gone.
 */
export function AlbumLiveEvents({ children }: { children: ReactNode }) {
  const { baseUrl, getToken, userId } = usePhotosLibrary().service;
  const [albumId, setAlbumId] = useState<string | null>(null);

  useLiveQueryInvalidation({
    url: `${baseUrl}/api/events`,
    topics: PHOTOS_LIBRARY_LIVE_TOPICS,
    subscription: [
      { topic: PHOTOS_LIBRARY_LIVE_TOPICS.albums },
      ...(albumId
        ? [{ topic: PHOTOS_LIBRARY_LIVE_TOPICS.album, id: albumId }]
        : []),
      ...(userId
        ? [{ topic: PHOTOS_LIBRARY_LIVE_TOPICS.uploads, id: userId }]
        : []),
    ],
    getToken,
    enabled: userId !== null,
    queryKeys: [albumKeys.all],
    queryKeysFor: (event): QueryKey[] => {
      switch (event.topic) {
        case 'albums':
          return [albumKeys.albums(), albumKeys.bySlug()];
        case 'album':
          // The album's count and dates, its pages, and the item open in it (and its neighbors).
          return [
            albumKeys.bySlug(),
            albumKeys.items(event.id),
            albumKeys.item(),
          ];
        case 'uploads':
          return [albumKeys.uploads()];
      }
    },
  });

  return (
    <WatchAlbumContext.Provider value={setAlbumId}>
      {children}
    </WatchAlbumContext.Provider>
  );
}

/** Hears about this album's changes while the calling component is mounted. */
export function useWatchAlbum(albumId: string | undefined): void {
  const watch = useContext(WatchAlbumContext);
  useEffect(() => {
    if (!albumId) return;
    watch(albumId);
    return () => watch(null);
  }, [watch, albumId]);
}
