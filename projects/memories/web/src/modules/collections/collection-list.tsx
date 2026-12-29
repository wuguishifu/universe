'use client';

import Link from 'next/link';

import {
  displayTitle,
  formatCount,
  formatDateRange,
} from '@libs/photos-library-client';
import { NoSuchPage, PageLinks } from '@libs/photos-library-web';
import {
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@libs/web-ui';
import { useCollections } from '@projects/memories-client';
import type { Collection } from '@projects/memories-contracts';

import { ALBUMS_PATH } from '../albums/paths';
import { MemoriesMark } from '../brand/mark';

import { CollectionCovers } from './collection-covers';
import { collectionHref, collectionsHref } from './paths';

const GRID =
  'grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5';

/** A page of the collections in every album the user can see, newest first, by year. */
export function CollectionList({ page }: { page: number }) {
  const { data, error } = useCollections(page);
  // collections/error.tsx offers to try again.
  if (error) throw error;
  if (data === undefined) return <CollectionListSkeleton />;
  if (data.total === 0) return <NoCollections />;
  return (
    <>
      {page > data.pageCount && (
        <NoSuchPage
          page={page}
          lastPageHref={collectionsHref(data.pageCount)}
        />
      )}
      <div className="space-y-12">
        {byYear(data.collections).map(({ year, collections }) => (
          <section key={year} aria-labelledby={`year-${year}`}>
            <h2
              id={`year-${year}`}
              className="mb-4 font-display text-3xl font-semibold text-primary"
            >
              {year}
            </h2>
            <ul className={GRID}>
              {collections.map((collection) => (
                <li key={collection.id}>
                  <CollectionCard collection={collection} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {data.pageCount > 1 && (
        <PageLinks
          page={page}
          pageCount={data.pageCount}
          hrefFor={collectionsHref}
        />
      )}
    </>
  );
}

function CollectionCard({ collection }: { collection: Collection }) {
  const { title, album, itemCount, startAt, endAt, covers } = collection;
  return (
    <Link
      href={collectionHref(collection.id)}
      className="group block rounded-xl outline-none"
    >
      <div className="aspect-square overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow group-hover:ring-2 group-hover:ring-primary group-focus-visible:ring-3 group-focus-visible:ring-primary">
        <CollectionCovers covers={covers} />
      </div>
      <h3 className="mt-2 leading-snug font-semibold text-balance transition-colors group-hover:text-primary">
        {title}
      </h3>
      <p className="mt-0.5 truncate text-sm text-muted-foreground">
        {displayTitle(album.title)}
      </p>
      <p className="text-sm text-muted-foreground">
        {itemCount === 0
          ? 'Nothing here yet'
          : [formatDateRange(startAt, endAt), formatCount(itemCount, 'item')]
              .filter(Boolean)
              .join(' · ')}
      </p>
    </Link>
  );
}

function NoCollections() {
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyMedia>
          <MemoriesMark className="h-12 w-auto text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle className="font-display text-xl font-semibold">
          No collections yet
        </EmptyTitle>
        <EmptyDescription className="text-base">
          Collections are named parts of an album. Open one, select some photos,
          and choose Group.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link
          href={ALBUMS_PATH}
          className={buttonVariants({ variant: 'link' })}
        >
          See your albums
        </Link>
      </EmptyContent>
    </Empty>
  );
}

function CollectionListSkeleton() {
  return (
    <ul className={GRID}>
      {Array.from({ length: 10 }, (_, i) => (
        <li key={i} aria-hidden>
          <Skeleton className="aspect-square rounded-xl bg-card" />
          <Skeleton className="mt-2 h-5 w-2/3 bg-card" />
          <Skeleton className="mt-2 h-4 w-1/2 bg-card" />
        </li>
      ))}
    </ul>
  );
}

/** They come newest first, by their earliest item, or by when they were made while they have none. */
function byYear(
  collections: readonly Collection[],
): { year: number; collections: Collection[] }[] {
  const years: { year: number; collections: Collection[] }[] = [];
  for (const collection of collections) {
    const year = new Date(
      collection.startAt ?? collection.createdAt,
    ).getFullYear();
    const last = years.at(-1);
    if (last?.year === year) last.collections.push(collection);
    else years.push({ year, collections: [collection] });
  }
  return years;
}
