'use client';

import { useDownloadCut } from '@projects/clipper-client';

import { DownloadButton } from '../download/download-button';
import { useOpenExternal } from '../providers/clipper-ui-provider';

/** Saves the cut, through the app's `openExternal` (or by going to its URL). */
export function useSaveCut(cutId: string) {
  const download = useDownloadCut(cutId, useOpenExternal());
  return { ...download, save: () => download.mutate() };
}

/** Downloads the cut: shown to anyone who can see it, as the service lets them download it. */
export function DownloadCutButton({ cutId }: { cutId: string }) {
  const download = useSaveCut(cutId);
  return (
    <DownloadButton
      pending={download.isPending}
      error={download.error}
      onClick={download.save}
    />
  );
}
