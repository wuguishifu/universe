import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { TokenAuthGuard } from '../../auth/token-auth.guard';
import { PipelineService } from '../pipeline/pipeline.service';

import { ClipsService } from './clips.service';

const notFound = (clipId: string) =>
  ({ status: 404, body: { message: `No clip ${clipId}` } }) as const;

@UseGuards(TokenAuthGuard('apiToken'))
@Controller()
export class ClipsController {
  constructor(
    private readonly clipsService: ClipsService,
    private readonly pipelineService: PipelineService,
  ) {}

  @TsRestHandler(clipperRootRouter.clips.create)
  public create() {
    return tsRestHandler(clipperRootRouter.clips.create, async ({ body }) => ({
      status: 200,
      body: await this.clipsService.create(body),
    }));
  }

  @TsRestHandler(clipperRootRouter.clips.process)
  public process() {
    return tsRestHandler(
      clipperRootRouter.clips.process,
      async ({ params: { clipId } }) => {
        const result = await this.pipelineService.process(clipId);
        switch (result.status) {
          case 'not_found':
            return notFound(clipId);
          case 'not_uploaded':
            return {
              status: 409,
              body: {
                message: `Clip ${clipId}'s original isn't uploaded; PUT it to the URL from creating the clip`,
              },
            };
          case 'too_long':
            return { status: 422, body: { message: result.message } };
          case 'processing':
            return { status: 202, body: result.processed };
        }
      },
    );
  }

  @TsRestHandler(clipperRootRouter.clips.get)
  public get() {
    return tsRestHandler(
      clipperRootRouter.clips.get,
      async ({ params: { clipId } }) => {
        const clip = await this.pipelineService.get(clipId);
        if (!clip) return notFound(clipId);
        return { status: 200, body: clip };
      },
    );
  }
}
