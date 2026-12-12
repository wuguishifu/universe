import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  commands,
  type GameListInfo,
  onSeenGamesChanged,
  type SeenGame,
} from '../../tauri/lib/commands';

const SEEN_GAMES_KEY = ['seen-games'];

/**
 * The games Clipper detected and recorded, most recently seen first (src-tauri/src/seen_games.rs),
 * read again whenever Rust says they changed.
 */
export function useSeenGames(): SeenGame[] {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: SEEN_GAMES_KEY,
    queryFn: commands.listSeenGames,
    staleTime: Infinity,
  });
  useEffect(
    () =>
      onSeenGamesChanged(
        () => void queryClient.invalidateQueries({ queryKey: SEEN_GAMES_KEY }),
      ),
    [queryClient],
  );
  return data ?? [];
}

/** The list of games Clipper knows: its date and size. */
export function useGameListInfo(): GameListInfo | undefined {
  const { data } = useQuery({
    queryKey: ['game-list-info'],
    queryFn: commands.getGameListInfo,
    // It only changes when a newer list is fetched, at most daily.
    staleTime: 60 * 60 * 1000,
  });
  return data;
}
