import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { TokenAuthGuard } from '../../auth/token-auth.guard';
import { PipelineService } from '../pipeline/pipeline.service';

import { ClipsService } from './clips.service';

@UseGuards(TokenAuthGuard('apiToken'))
@Controller()
export class ClipsController {
  constructor(
    private readonly clipsService: ClipsService,
    private readonly pipelineService: PipelineService,
  ) {}

  @TsRestHandler(clipperRootRouter.clips.uploadUrls)
  public uploadUrls() {
    return tsRestHandler(
      clipperRootRouter.clips.uploadUrls,
      async ({ body }) => ({
        status: 200,
        body: await this.clipsService.uploadUrls(body.clips),
      }),
    );
  }

  @TsRestHandler(clipperRootRouter.clips.rawUploadUrl)
  public rawUploadUrl() {
    return tsRestHandler(
      clipperRootRouter.clips.rawUploadUrl,
      async ({ body }) => ({
        status: 200,
        body: await this.clipsService.rawUploadUrl(body),
      }),
    );
  }

  @TsRestHandler(clipperRootRouter.clips.process)
  public process() {
    return tsRestHandler(clipperRootRouter.clips.process, async ({ body }) => {
      const result = await this.pipelineService.process(body);
      if (result === 'not_uploaded') {
        return {
          status: 409,
          body: {
            message: `Clip ${body.sha256}'s original isn't uploaded; get a URL from raw-upload-url`,
          },
        };
      }
      return { status: 202, body: result };
    });
  }

  @TsRestHandler(clipperRootRouter.clips.get)
  public get() {
    return tsRestHandler(
      clipperRootRouter.clips.get,
      async ({ params: { sha256 } }) => {
        const clip = await this.pipelineService.get(sha256);
        if (!clip) {
          return { status: 404, body: { message: `No clip ${sha256}` } };
        }
        return { status: 200, body: clip };
      },
    );
  }
}
