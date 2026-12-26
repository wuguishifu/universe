import { Controller } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { postgresBackupsRouter } from '@platform/postgres-backups-contracts';

import { StatusService } from './status.service';

@Controller()
export class StatusController {
  constructor(private readonly statusService: StatusService) {}

  @Implement(postgresBackupsRouter.overview)
  public overview() {
    return implement(postgresBackupsRouter.overview).handler(() =>
      this.statusService.overview(),
    );
  }

  @Implement(postgresBackupsRouter.backups)
  public backups() {
    return implement(postgresBackupsRouter.backups).handler(async () => ({
      backups: await this.statusService.backups(),
    }));
  }

  @Implement(postgresBackupsRouter.runs)
  public runs() {
    return implement(postgresBackupsRouter.runs).handler(async () => ({
      runs: await this.statusService.runs(),
    }));
  }

  @Implement(postgresBackupsRouter.startRun)
  public startRun() {
    return implement(postgresBackupsRouter.startRun).handler(
      async ({
        input: {
          body: { schedule },
        },
        errors,
      }) => {
        const jobId = await this.statusService.startRun(schedule);
        if (jobId === null) {
          throw errors.BAD_REQUEST({
            message: `There's no "${schedule}" schedule`,
          });
        }
        return { jobId };
      },
    );
  }

  @Implement(postgresBackupsRouter.tables)
  public tables() {
    return implement(postgresBackupsRouter.tables).handler(() =>
      this.statusService.tables(),
    );
  }
}
