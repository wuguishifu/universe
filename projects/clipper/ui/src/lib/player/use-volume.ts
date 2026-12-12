'use client';

import { useSyncExternalStore } from 'react';

import {
  DEFAULT_VOLUME,
  type PlayerVolume,
  volumeStore,
  watchOtherTabs,
} from './volume';

const subscribe = (listener: () => void) => {
  watchOtherTabs();
  return volumeStore.subscribe(listener);
};
// The server can't know what's stored, so it renders the default and the browser catches up.
const serverVolume = () => DEFAULT_VOLUME;

/** The volume every player shares (see volume.ts), and a setter for it. */
export function useVolume(): [PlayerVolume, (next: PlayerVolume) => void] {
  const volume = useSyncExternalStore(
    subscribe,
    volumeStore.get,
    serverVolume,
  );
  return [volume, volumeStore.set];
}

/**
 * Use as the callback ref of a `<video>` with the browser's own controls: it starts at the shared
 * volume, follows it, and stores whatever its controls set.
 */
export function persistVolume(video: HTMLVideoElement | null) {
  if (!video) return;
  const apply = () => {
    const { volume, muted } = volumeStore.get();
    video.volume = volume;
    video.muted = muted;
  };
  const store = () =>
    volumeStore.set({ volume: video.volume, muted: video.muted });
  apply();
  const unsubscribe = subscribe(apply);
  video.addEventListener('volumechange', store);
  return () => {
    unsubscribe();
    video.removeEventListener('volumechange', store);
  };
}
