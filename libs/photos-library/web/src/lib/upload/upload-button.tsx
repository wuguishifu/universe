'use client';

import { PlusIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useRef } from 'react';

import type {
  UploadDestination,
  UploadPurpose,
} from '@libs/photos-library-client';
import { Button } from '@libs/web-ui';

import { UPLOAD_ACCEPT } from './browser-uploads';
import { useUploadQueue } from './upload-provider';

/** Opens the photo picker straight away; what's picked goes into the tray's queue. */
export function UploadButton({
  album,
  purpose,
  variant,
  className,
  children = 'Upload',
}: {
  album: UploadDestination;
  /** What else the files are for, for the app to do (see `UploadPurpose`). */
  purpose?: UploadPurpose;
  variant?: ComponentProps<typeof Button>['variant'];
  className?: string;
  /** What it says. */
  children?: ReactNode;
}) {
  const queue = useUploadQueue();
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <Button
        size="lg"
        variant={variant}
        className={className}
        onClick={() => input.current?.click()}
      >
        {children}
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
          if (files.length > 0) queue.add(album, files, purpose);
        }}
      />
    </>
  );
}
