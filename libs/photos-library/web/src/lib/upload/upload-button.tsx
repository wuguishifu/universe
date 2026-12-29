'use client';

import { PlusIcon } from 'lucide-react';
import { useRef } from 'react';

import type { UploadDestination } from '@libs/photos-library-client';
import { Button } from '@libs/web-ui';

import { UPLOAD_ACCEPT } from './browser-uploads';
import { useUploadQueue } from './upload-provider';

/** Opens the photo picker straight away; what's picked goes into the tray's queue. */
export function UploadButton({
  album,
  className,
}: {
  album: UploadDestination;
  className?: string;
}) {
  const queue = useUploadQueue();
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <Button
        size="lg"
        className={className}
        onClick={() => input.current?.click()}
      >
        Upload
        <PlusIcon data-icon="inline-end" />
      </Button>
      <input
        ref={input}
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
    </>
  );
}
