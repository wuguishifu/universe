'use client';

import { PlusIcon } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

import type { UploadDestination } from '@libs/photos-library-client';
import { Button } from '@libs/web-ui';

import { UPLOAD_ACCEPT } from './browser-uploads';
import { useUploadQueue } from './upload-provider';

/** The photo picker, for a button of any kind; what's picked goes into the tray's queue. */
export function useUploadPicker(album: UploadDestination): {
  /** Opens it. The browser only allows that while handling a click or a key. */
  open: () => void;
  /** Has to be on the page until something's picked, so not in a menu that closes. */
  input: ReactNode;
} {
  const queue = useUploadQueue();
  const ref = useRef<HTMLInputElement>(null);
  return {
    open: () => ref.current?.click(),
    input: (
      <input
        ref={ref}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // So picking the same files again still fires a change.
          event.target.value = '';
          if (files.length > 0) queue.add(album, files);
        }}
      />
    ),
  };
}

/** Opens the photo picker straight away. */
export function UploadButton({
  album,
  className,
}: {
  album: UploadDestination;
  className?: string;
}) {
  const { open, input } = useUploadPicker(album);
  return (
    <>
      <Button size="lg" className={className} onClick={open}>
        Upload
        <PlusIcon data-icon="inline-end" />
      </Button>
      {input}
    </>
  );
}
