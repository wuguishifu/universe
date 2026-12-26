import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import { ORPCError } from '@orpc/server';

import { clipperRootRouter } from '@projects/clipper-contracts';

import { TokenAuthGuard } from '../../auth/token-auth.guard';

import { RunsService } from './runs.service';

const notFound = (runId: string) =>
  new ORPCError('NOT_FOUND', { message: `No run ${runId}` });

@UseGuards(TokenAuthGuard)
@Controller()
export class RunsController {
  constructor(private readonly runsService: RunsService) {}

  @Implement(clipperRootRouter.runs.rerun)
  public rerun() {
    return implement(clipperRootRouter.runs.rerun).handler(
      async ({
        input: {
          params: { runId },
          body,
        },
      }) => {
        const result = await this.runsService.rerun(runId, body);
        if (result === 'not_found') throw notFound(runId);
        return result;
      },
    );
  }

  @Implement(clipperRootRouter.runs.get)
  public get() {
    return implement(clipperRootRouter.runs.get).handler(
      async ({
        input: {
          params: { runId },
        },
      }) => {
        const run = await this.runsService.get(runId);
        if (!run) throw notFound(runId);
        return run;
      },
    );
  }

  @Implement(clipperRootRouter.runs.clipJobs)
  public clipJobs() {
    return implement(clipperRootRouter.runs.clipJobs).handler(
      async ({
        input: {
          params: { runId },
          query,
        },
      }) => {
        const page = await this.runsService.clipJobs(runId, query);
        if (!page) throw notFound(runId);
        return page;
      },
    );
  }

  @Implement(clipperRootRouter.runs.cancel)
  public cancel() {
    return implement(clipperRootRouter.runs.cancel).handler(
      async ({
        input: {
          params: { runId },
        },
      }) => {
        const result = await this.runsService.cancel(runId);
        if (result === 'not_found') throw notFound(runId);
        return result;
      },
    );
  }
}
