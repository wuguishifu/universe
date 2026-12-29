import { cn } from 'cn';

import type { Collection } from '@projects/memories-contracts';

import { MemoriesMark } from '../brand/mark';

/** A collection's first few thumbnails, side by side, filling its box: what tells it from a photo. */
export function CollectionCovers({ covers }: Pick<Collection, 'covers'>) {
  if (covers.length === 0) {
    return (
      <div className="flex size-full items-center justify-center">
        <MemoriesMark className="h-1/4 w-auto text-muted-foreground/50" />
      </div>
    );
  }
  return (
    <div
      className={cn(
        'grid size-full gap-px',
        covers.length > 1 && 'grid-cols-2',
        covers.length > 2 && 'grid-rows-2',
      )}
    >
      {covers.map((cover, i) => (
        <img
          key={cover.url}
          src={cover.url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={cn(
            'size-full min-h-0 object-cover',
            covers.length === 3 && i === 0 && 'row-span-2',
          )}
        />
      ))}
    </div>
  );
}
