import { z } from 'zod';

/** At most this many games' icons are looked up at once: more than anyone has played. */
export const MAX_GAME_ICON_NAMES = 500;

/** A longer name is no game in the list, so it's never looked up. */
export const MAX_GAME_ICON_NAME_LENGTH = 200;

/** The games, by name as clips and originals carry them, to look up the icons of. */
export const gameIconsQuerySchema = z.object({
  names: z
    .string()
    .min(1)
    .max(MAX_GAME_ICON_NAME_LENGTH)
    .array()
    .max(MAX_GAME_ICON_NAMES),
});
export type GameIconsQuery = z.infer<typeof gameIconsQuerySchema>;

/**
 * Each game's icon, a small square image, by name. A game that isn't in the games list, or has no
 * icon, is left out.
 */
export const gameIconsSchema = z.object({
  icons: z.record(z.string(), z.url()),
});
export type GameIcons = z.infer<typeof gameIconsSchema>;
