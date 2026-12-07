import { c } from './contract';
import { clipsRouter } from './routers/clips.router';
import { cutsRouter } from './routers/cuts.router';
import { libraryRouter } from './routers/library.router';
import { runsRouter } from './routers/runs.router';

export const clipperRootRouter = c.router(
  {
    runs: runsRouter,
    clips: clipsRouter,
    library: libraryRouter,
    cuts: cutsRouter,
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
