'use client';

import { HeartIcon } from 'lucide-react';
import { type ReactNode, useCallback } from 'react';

import { useFavorites } from '@projects/memories-client';

/** A heart on each of the viewer's favorites in a grid, for a `Timeline`'s `renderMark`. */
export function useFavoriteMark(): (item: { id: string }) => ReactNode {
  const favorites = useFavorites();
  return useCallback(
    ({ id }) =>
      favorites?.has(id) && (
        <span className="block rounded-md bg-background/85 p-1">
          <HeartIcon aria-hidden className="size-3 fill-current" />
          <span className="sr-only">Favorite</span>
        </span>
      ),
    [favorites],
  );
}
