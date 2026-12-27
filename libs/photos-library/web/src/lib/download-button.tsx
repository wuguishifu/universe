'use client';

import { DownloadIcon } from 'lucide-react';
import { useState } from 'react';

import {
  formatBytes,
  usePhotosLibraryService,
} from '@libs/photos-library-client';
import type { ItemMedia } from '@libs/photos-library-contracts';
import { Button, Spinner } from '@libs/web-ui';

/**
 * Downloads the item's original: straight from storage, or if it may not say when it was taken, from
 * the service, which puts that in.
 */
export function DownloadButton({ item }: { item: ItemMedia }) {
  const { client } = usePhotosLibraryService();
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const { url, sizeBytes, mayLackDate } = item.original;
  const size = (
    <span className="text-muted-foreground">{formatBytes(sizeBytes)}</span>
  );

  if (!mayLackDate) {
    return (
      <Button variant="outline" asChild>
        <a href={url} download={item.name}>
          <DownloadIcon />
          <span className="hidden sm:inline">Original</span>
          {size}
        </a>
      </Button>
    );
  }

  const download = async () => {
    setState('loading');
    try {
      const file = await client.items.original({ params: { itemId: item.id } });
      save(file, item.name);
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  return (
    <Button
      variant="outline"
      disabled={state === 'loading'}
      onClick={() => void download()}
    >
      {state === 'loading' ? <Spinner /> : <DownloadIcon />}
      {state === 'failed' ? (
        <span role="alert">Couldn’t download. Try again</span>
      ) : (
        <span className="hidden sm:inline">Original</span>
      )}
      {size}
    </Button>
  );
}

/** Saves a file the page has, as a link to download it would. */
function save(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Not at once: the browser may not have started reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
