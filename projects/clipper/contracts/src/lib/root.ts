import { c } from './contract';
import { clipsRouter } from './routers/clips.router';
import { cutsRouter } from './routers/cuts.router';
import { gamesRouter } from './routers/games.router';
import { libraryRouter } from './routers/library.router';
import { originalsRouter } from './routers/originals.router';
import { runsRouter } from './routers/runs.router';
import { settingsRouter } from './routers/settings.router';
import { usersRouter } from './routers/users.router';

export const clipperRootRouter = c.router(
  {
    runs: runsRouter,
    clips: clipsRouter,
    library: libraryRouter,
    cuts: cutsRouter,
    originals: originalsRouter,
    settings: settingsRouter,
    users: usersRouter,
    games: gamesRouter,
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
