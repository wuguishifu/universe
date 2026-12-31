'use client';

import { cn } from 'cn';
import { HeartIcon } from 'lucide-react';

import { Button } from '@libs/web-ui';
import { useFavorites, useSetFavorites } from '@projects/memories-client';
import type { AlbumItem } from '@projects/memories-contracts';

/**
 * The heart of an item that's open: whether it's a favorite, and a click to change that. Only for what
 * the viewer uploaded.
 */
export function FavoriteButton({
  item,
}: {
  item: Pick<AlbumItem, 'id' | 'canDelete'>;
}) {
  const favorites = useFavorites();
  const setFavorites = useSetFavorites();
  if (!item.canDelete) return null;
  const isFavorite = favorites?.has(item.id) ?? false;
  return (
    <>
      {setFavorites.isError && (
        <p role="alert" className="text-xs font-medium text-destructive">
          Couldn&apos;t save. Try again?
        </p>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Favorite"
        aria-pressed={isFavorite}
        disabled={!favorites}
        onClick={() =>
          setFavorites.mutate({ itemIds: [item.id], favorite: !isFavorite })
        }
      >
        <HeartIcon className={cn(isFavorite && 'fill-current')} />
      </Button>
    </>
  );
}
