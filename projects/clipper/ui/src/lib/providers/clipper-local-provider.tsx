'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect } from 'react';

import { clipperKeys } from '@projects/clipper-client';
import type { ClipCategory } from '@projects/clipper-contracts';

/**
 * A recording kept on the user's device rather than uploaded. Only an app that records (clipper-
 * desktop) has these.
 */
export type LocalOriginal = {
  /** The app's own ID for it, in its routes. */
  id: string;
  game: string | null;
  /** The recording device's local time, with no offset. */
  recordedAt: string | null;
  /** Null until the app's read it from the file. */
  durationSec: number | null;
  sizeBytes: number | null;
  /** A frame of it, or null when there isn't one (yet). */
  thumbnailUrl: string | null;
  /** Where the video plays from. */
  videoUrl: string;
  /** Where its upload is, once one's asked for: it isn't to be cut or deleted meanwhile. */
  upload: 'queued' | 'uploading' | null;
  /** Why its last upload didn't go through, if it didn't. */
  uploadError: string | null;
};

/**
 * A cut made on the user's device from a recording there. It isn't uploaded, so it has no share
 * link.
 */
export type LocalCut = {
  id: string;
  title: string;
  category: ClipCategory;
  game: string | null;
  /** When the recording it's from was made: the device's local time, with no offset. */
  recordedAt: string | null;
  durationSec: number;
  thumbnailUrl: string | null;
  videoUrl: string;
  /**
   * The ID of the recording on the device it was cut from, as `LocalOriginal.id`: null once the
   * device no longer knows it.
   */
  originalId: string | null;
  /** Where in that recording it was cut from, in seconds. */
  startSec: number;
  endSec: number;
};

/** A cut to make of a recording on the device. */
export type LocalEdit = {
  startSec: number;
  endSec: number;
  title: string;
  category: ClipCategory;
};

/**
 * Where an app keeps recordings on the user's device, for the shared views to list alongside the
 * ones uploaded. Each call rejects with a message fit to show.
 */
export type ClipperLocalSource = {
  originals: {
    /** Every recording on the device, newest first. */
    list: () => Promise<LocalOriginal[]>;
    /** Deletes the recording's file from the device. */
    delete: (id: string) => Promise<void>;
    /**
     * Uploads it (after which it's deleted from the device). Left out when it can't be uploaded
     * now, like when nobody's signed in.
     */
    upload?: (id: string) => Promise<void>;
    /** Saves a copy of its file where the user picks. Resolves false if they cancel. */
    saveAs: (id: string) => Promise<boolean>;
    /** Cuts part of it into a new file on the device, keeping the recording. */
    cut: (id: string, edit: LocalEdit) => Promise<LocalCut>;
  };
  cuts: {
    /** Every cut on the device, newest first. */
    list: () => Promise<LocalCut[]>;
    /** Deletes the cut's file from the device. */
    delete: (id: string) => Promise<void>;
    /** Saves a copy of the cut's file where the user picks. Resolves false if they cancel. */
    saveAs: (id: string) => Promise<boolean>;
    /** Shows the cut's file where it is (in Explorer, say). */
    reveal: (id: string) => Promise<void>;
  };
  routes: {
    /** A recording on the device's editor. */
    original: (id: string) => string;
    /** A cut on the device's page. */
    cut: (id: string) => string;
  };
  /** Calls `onChange` whenever what's on the device changes. Returns a function that stops it. */
  subscribe: (onChange: () => void) => () => void;
};

const ClipperLocalContext = createContext<ClipperLocalSource | null>(null);

/**
 * Gives the shared clipper views below it the recordings on this device, listed with the uploaded
 * ones, and still there when the service can't be reached or nobody's signed in. Without it (on
 * clipper-web), the views show only what's uploaded.
 */
export function ClipperLocalProvider({
  value,
  children,
}: {
  value: ClipperLocalSource;
  children: ReactNode;
}) {
  // What's on the device loads again whenever the app says it changed: subscribed once here, not
  // in every view that lists it.
  const queryClient = useQueryClient();
  useEffect(
    () =>
      value.subscribe(
        () =>
          void queryClient.invalidateQueries({
            queryKey: clipperKeys.local.queryKey,
          }),
      ),
    [value, queryClient],
  );
  return (
    <ClipperLocalContext.Provider value={value}>
      {children}
    </ClipperLocalContext.Provider>
  );
}

/** The app's local source, or null when it has none. */
export function useClipperLocal(): ClipperLocalSource | null {
  return useContext(ClipperLocalContext);
}
