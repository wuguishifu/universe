'use client';

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@libs/web-ui';

import { usePhotosLibrary } from './photos-library-context';

/** What an album, or anything like it, shows when there's nothing in it. */
export function EmptyList({
  title = 'Nothing here yet!',
  description = 'Upload photos and videos to get this album started.',
}: {
  title?: string;
  description?: string;
}) {
  const { Mark } = usePhotosLibrary();
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyMedia>
          <Mark className="h-12 w-auto text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle className="font-display text-xl font-semibold">
          {title}
        </EmptyTitle>
        <EmptyDescription className="text-base">{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
