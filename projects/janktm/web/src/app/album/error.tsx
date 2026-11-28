'use client';

import { buttonVariants } from '@libs/web-ui';

import { MonitorMark } from '../../modules/brand/logo';

export default function AlbumError({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 p-6 text-center">
      <MonitorMark className="h-12 w-auto text-muted-foreground" />
      <p className="text-muted-foreground">
        Something went wrong loading the album.
      </p>
      <button type="button" onClick={reset} className={buttonVariants()}>
        Try again
      </button>
    </main>
  );
}
