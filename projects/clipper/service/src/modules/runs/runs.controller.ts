import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { TokenAuthGuard } from '../../auth/token-auth.guard';

import { RunsService } from './runs.service';

const notFound = (runId: string) =>
  ({ status: 404, body: { message: `No run ${runId}` } }) as const;

@UseGuards(TokenAuthGuard('apiToken'))
@Controller()
export class RunsController {
  constructor(private readonly runsService: RunsService) {}

  @TsRestHandler(clipperRootRouter.runs.create)
  public create() {
    return tsRestHandler(clipperRootRouter.runs.create, async ({ body }) => ({
      status: 201,
      body: await this.runsService.create(body),
    }));
  }

  @TsRestHandler(clipperRootRouter.runs.addClips)
  public addClips() {
    return tsRestHandler(
      clipperRootRouter.runs.addClips,
      async ({ params: { runId }, body }) => {
        const result = await this.runsService.addClips(runId, body.clips);
        if (result === 'not_found') return notFound(runId);
        if (result === 'cancelled') {
          return {
            status: 409,
            body: { message: `Run ${runId} was cancelled` },
          };
        }
        return { status: 200, body: result };
      },
    );
  }

  @TsRestHandler(clipperRootRouter.runs.rerun)
  public rerun() {
    return tsRestHandler(
      clipperRootRouter.runs.rerun,
      async ({ params: { runId }, body }) => {
        const result = await this.runsService.rerun(runId, body);
        if (result === 'not_found') return notFound(runId);
        return { status: 201, body: result };
      },
    );
  }

  @TsRestHandler(clipperRootRouter.runs.get)
  public get() {
    return tsRestHandler(
      clipperRootRouter.runs.get,
      async ({ params: { runId } }) => {
        const run = await this.runsService.get(runId);
        if (!run) return notFound(runId);
        return { status: 200, body: run };
      },
    );
  }

  @TsRestHandler(clipperRootRouter.runs.clipJobs)
  public clipJobs() {
    return tsRestHandler(
      clipperRootRouter.runs.clipJobs,
      async ({ params: { runId }, query }) => {
        const page = await this.runsService.clipJobs(runId, query);
        if (!page) return notFound(runId);
        return { status: 200, body: page };
      },
    );
  }

  @TsRestHandler(clipperRootRouter.runs.cancel)
  public cancel() {
    return tsRestHandler(
      clipperRootRouter.runs.cancel,
      async ({ params: { runId } }) => {
        const result = await this.runsService.cancel(runId);
        if (result === 'not_found') return notFound(runId);
        return { status: 200, body: result };
      },
    );
  }
}
