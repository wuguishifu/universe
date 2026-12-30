import { cn } from 'cn';
import Link from 'next/link';

import { formatCount } from '@libs/photos-library-client';
import type { Collection } from '@projects/memories-contracts';

import { CollectionCovers } from './collection-covers';
import { collectionHref } from './paths';

/** A collection as one square among an album's items. */
export function CollectionTile({
  collection,
  waiting,
  disabled,
}: {
  collection: Collection;
  /** Whether to hold off loading its covers. */
  waiting: boolean;
  /** While items are being selected, which it isn't one of. */
  disabled: boolean;
}) {
  const { title, itemCount, covers } = collection;
  return (
    <Link
      href={collectionHref(collection.id)}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : undefined}
      className={cn(
        'group relative block aspect-square overflow-hidden bg-card outline-none focus-visible:ring-3 focus-visible:ring-primary focus-visible:ring-inset',
        disabled && 'pointer-events-none opacity-35',
      )}
    >
      {!waiting && <CollectionCovers covers={covers} />}
      {/* Always light on dark, whatever's in the photos. */}
      <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/55 to-transparent px-2 pt-8 pb-1.5 text-white">
        <span className="block truncate text-sm leading-tight font-semibold">
          {title}
        </span>
        <span className="block truncate text-xs text-white/80">
          {itemCount === 0 ? 'Empty' : formatCount(itemCount, 'item')}
        </span>
      </span>
      <span className="pointer-events-none absolute inset-0 bg-primary/0 transition-colors group-hover:bg-primary/10" />
    </Link>
  );
}
