import { Controller, Get, Headers, Logger, Res } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';
import type { FastifyReply } from 'fastify';

import { join } from 'node:path';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { loadGameIcons, lookUpGameIcons } from './game-icons';
import { loadGamesList, respond } from './games-list';

const router = clipperRootRouter.games;

/**
 * The games recorders detect: `GET /api/games`, public, since recorders fetch it before anyone
 * signs in. It's a plain route rather than a ts-rest one because it answers with pre-gzipped bytes
 * and 304s, which ts-rest's JSON responses can't. And the games' icons, for the apps' game
 * pickers, also public: they're the same for everyone.
 */
@Controller()
export class GamesController {
  private readonly logger = new Logger(GamesController.name);
  // Copied next to main.js by the build (webpack.config.js).
  private readonly list = loadGamesList(join(__dirname, 'games.json'));
  private readonly icons = loadGameIcons(join(__dirname, 'icons.json'));

  constructor() {
    if (this.list) {
      this.logger.log(`Serving the games list from ${this.list.version}`);
    } else {
      this.logger.warn(
        'No games list was built in (nx fetch clipper-games); GET /api/games answers 503',
      );
    }
    if (this.icons.size === 0) {
      this.logger.warn(
        'No game icons were built in (nx fetch clipper-games); game pickers show placeholders',
      );
    }
  }

  @Get('api/games')
  public get(
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Headers('accept-encoding') acceptEncoding: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const { status, headers, body } = respond(this.list, {
      ifNoneMatch,
      acceptEncoding,
    });
    reply.status(status).headers(headers).send(body);
  }

  @TsRestHandler(router.icons)
  public gameIcons() {
    return tsRestHandler(router.icons, ({ body: { names } }) =>
      Promise.resolve({
        status: 200 as const,
        body: { icons: lookUpGameIcons(this.icons, names) },
      }),
    );
  }
}
