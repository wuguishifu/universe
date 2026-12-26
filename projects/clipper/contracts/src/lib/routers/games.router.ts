import { z } from 'zod';

import { oc } from '../contract';
import { gameIconsQuerySchema, gameIconsSchema } from '../games';

/**
 * The games clipper knows, from Discord's list of detectable games. Public: they're the same for
 * everyone. (The list recorders detect games with is `GET /api/games`, a plain route; see
 * clipper-service's GamesController.)
 */
export const gamesRouter = oc.prefix('/games').router({
  icons: oc
    .route({
      method: 'POST',
      path: '/icons',
      description:
        "Looks up games' icons by name, for game pickers. A POST so a long list of names fits.",
    })
    .input(z.object({ body: gameIconsQuerySchema }))
    .output(gameIconsSchema),
});
