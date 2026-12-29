'use client';

import { ArrowLeftIcon } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';

import {
  displayTitle,
  formatCount,
  formatDateRange,
  type ItemSelection,
  useAlbum,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';
import {
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Spinner,
} from '@libs/web-ui';

import { AlbumDateButton } from './album-date';
import { useWatchAlbum } from './album-live';
import { usePhotosLibrary } from './photos-library-context';
import { SelectButton } from './selection-bar';
import { UploadButton } from './upload/upload-button';

/**
 * An album's page around what's in it, which `children` shows once the album has loaded: its header,
 * with the app's `albumActions`, or that there's no such album.
 */
export function AlbumFrame({
  slug,
  selection,
  children,
}: {
  slug: string;
  /** For the header's Select. Without it items can't be selected. */
  selection?: ItemSelection;
  children: (album: Album) => ReactNode;
}) {
  const { basePath, Mark, albumActions } = usePhotosLibrary();
  const { data: album, error } = useAlbum(slug);
  useWatchAlbum(album?.id);
  const [leaving, setLeaving] = useState(false);

  // album/error.tsx offers to try again.
  if (error) throw error;
  if (album === undefined || (album === null && leaving)) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (album === null) {
    return (
      <Empty className="py-24">
        <EmptyHeader>
          <EmptyMedia>
            <Mark className="h-12 w-auto text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle className="font-display text-xl font-semibold">
            There&apos;s no album here
          </EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Link href={basePath} className={buttonVariants({ variant: 'link' })}>
            All albums
          </Link>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <>
      <PageHeader
        back={{ href: basePath, label: 'All albums' }}
        title={displayTitle(album.title)}
        details={
          album.itemCount > 0 && [
            formatDateRange(album.startAt, album.endAt),
            formatCount(album.itemCount, 'item'),
          ]
        }
      >
        {selection && album.itemCount > 0 && (
          <SelectButton selection={selection} />
        )}
        {albumActions?.(album, { setLeaving })}
        <AlbumDateButton album={album} />
        <UploadButton
          album={{ id: album.id, title: displayTitle(album.title) }}
        />
      </PageHeader>
      {children(album)}
    </>
  );
}

/** The top of an album's page, or of one like it: where it's in, its title, and its buttons. */
export function PageHeader({
  back,
  title,
  details,
  children,
}: {
  back: { href: string; label: string };
  title: string;
  /** What's under the title, leaving out what's empty. */
  details: readonly (string | null)[] | false;
  children: ReactNode;
}) {
  return (
    <header className="mb-6">
      <Link
        href={back.href}
        className="inline-flex max-w-full items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeftIcon className="size-4 shrink-0" />
        <span className="truncate">{back.label}</span>
      </Link>
      {/* The buttons go under the title when they'd leave it too little room. */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <h1 className="flex-1 basis-32 font-display text-3xl font-semibold text-balance sm:text-4xl">
          {title}
        </h1>
        <div className="mt-0.5 flex max-w-full shrink-0 flex-wrap gap-2 sm:mt-1.5">
          {children}
        </div>
      </div>
      {details && (
        <p className="mt-1 text-muted-foreground">
          {details.filter(Boolean).join(' · ')}
        </p>
      )}
    </header>
  );
}
