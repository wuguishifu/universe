'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { useState } from 'react';

import {
  type GameIcons,
  MAX_GAME_ICON_NAME_LENGTH,
  MAX_GAME_ICON_NAMES,
} from '@projects/clipper-contracts';

import { useClipperClient } from '../providers/clipper-service-provider';
import { reach, responseError } from '../service/errors';
import { clipperKeys } from '../service/keys';

/** Icons only change when the service ships a new games list. */
const ICONS_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * The icons of `games`, by name, for a game picker: none while they load, or when they can't be
 * looked up (offline, say), and the picker shows placeholders.
 */
export function useGameIcons(
  games: readonly string[],
): ReadonlyMap<string, string> {
  const client = useClipperClient();
  // Sorted, so the same games in another order share the lookup.
  // A name the service wouldn't take (a long window title from before games were detected) has no
  // icon anyway: asking with it would fail the whole lookup.
  const names = [...new Set(games)]
    .filter(
      (name) => name.length > 0 && name.length <= MAX_GAME_ICON_NAME_LENGTH,
    )
    .sort();
  const query = useQuery({
    queryKey: clipperKeys.gameIcons(names).queryKey,
    queryFn: async ({ signal }): Promise<GameIcons> => {
      // The service looks up so many at a time: more are asked for in several lookups.
      const chunks: string[][] = [];
      for (let i = 0; i < names.length; i += MAX_GAME_ICON_NAMES) {
        chunks.push(names.slice(i, i + MAX_GAME_ICON_NAMES));
      }
      const found = await Promise.all(
        chunks.map(async (chunk) => {
          const response = await reach(() =>
            client.games.icons({
              body: { names: chunk },
              fetchOptions: { signal },
            }),
          );
          if (response.status === 200) return response.body.icons;
          throw responseError(response);
        }),
      );
      return { icons: Object.fromEntries(found.flatMap(Object.entries)) };
    },
    enabled: names.length > 0,
    staleTime: ICONS_STALE_MS,
    // Keeps the icons shown while one more game's are looked up.
    placeholderData: keepPreviousData,
    retry: 1,
  });
  return new Map(Object.entries(query.data?.icons ?? {}));
}

/**
 * A game's icon, small and rounded, beside its name. A neutral square stands in for a game without
 * one, or whose icon doesn't load, so names stay lined up.
 */
export function GameIcon({
  src,
  className,
}: {
  src: string | undefined;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | undefined>();
  const classes = cn('size-4 shrink-0 rounded-sm', className);
  if (src === undefined || failed === src) {
    return <span aria-hidden className={cn(classes, 'bg-muted')} />;
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      width={16}
      height={16}
      loading="lazy"
      decoding="async"
      // Discord's CDN serves the icons: tell it nothing about the page they're shown on.
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(src)}
      className={cn(classes, 'bg-muted object-cover')}
    />
  );
}
