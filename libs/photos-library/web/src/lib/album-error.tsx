'use client';

import { Button } from '@libs/web-ui';

import { usePhotosLibrary } from './photos-library-context';

/** For an `error.tsx` of the app's, under the provider. */
export function AlbumError({ reset }: { reset: () => void }) {
  const { Mark } = usePhotosLibrary();
  return (
    <main className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 p-6 text-center">
      <Mark className="h-12 w-auto text-muted-foreground" />
      <p className="text-muted-foreground">
        Something went wrong loading this page.
      </p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
