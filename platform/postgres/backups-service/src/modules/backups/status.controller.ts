import { Controller } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { postgresBackupsRouter } from '@platform/postgres-backups-contracts';

import { StatusService } from './status.service';

@Controller()
export class StatusController {
  constructor(private readonly statusService: StatusService) {}

  @TsRestHandler(postgresBackupsRouter.overview)
  public overview() {
    return tsRestHandler(postgresBackupsRouter.overview, async () => ({
      status: 200,
      body: await this.statusService.overview(),
    }));
  }

  @TsRestHandler(postgresBackupsRouter.backups)
  public backups() {
    return tsRestHandler(postgresBackupsRouter.backups, async () => ({
      status: 200,
      body: { backups: await this.statusService.backups() },
    }));
  }

  @TsRestHandler(postgresBackupsRouter.runs)
  public runs() {
    return tsRestHandler(postgresBackupsRouter.runs, async () => ({
      status: 200,
      body: { runs: await this.statusService.runs() },
    }));
  }

  @TsRestHandler(postgresBackupsRouter.startRun)
  public startRun() {
    return tsRestHandler(postgresBackupsRouter.startRun, async ({ body }) => {
      const jobId = await this.statusService.startRun(body.schedule);
      return jobId === null
        ? {
            status: 400,
            body: { message: `There's no "${body.schedule}" schedule` },
          }
        : { status: 202, body: { jobId } };
    });
  }

  @TsRestHandler(postgresBackupsRouter.tables)
  public tables() {
    return tsRestHandler(postgresBackupsRouter.tables, async () => ({
      status: 200,
      body: await this.statusService.tables(),
    }));
  }
}
