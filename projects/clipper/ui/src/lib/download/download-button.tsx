'use client';

import { DownloadIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button, Spinner } from '@libs/web-ui';

/**
 * The Download button an opened clip or original shows, with a spinner while `pending` and, under
 * it, why the last download failed.
 */
export function DownloadButton({
  pending,
  error,
  onClick,
  children = 'Download',
}: {
  pending: boolean;
  error: Error | null;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={pending}
        onClick={onClick}
      >
        {pending ? <Spinner /> : <DownloadIcon />}
        {children}
      </Button>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
    </div>
  );
}
