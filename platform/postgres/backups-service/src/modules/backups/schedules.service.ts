import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';

import {
  POSTGRES_BACKUPS_QUEUE_CONFIG,
  type PostgresBackupsQueue,
} from '@platform/postgres-backups-contracts';

import { BackupConfigService } from '../../config/backup-config';

import {
  BACKUP_JOB_OPTIONS,
  CHECK_INTERVAL_MS,
  CHECK_JOB_OPTIONS,
} from './job-options';

const CHECK_SCHEDULER_ID = 'check';

/**
 * Keeps the backup queue's job schedulers in step with the config: one per schedule, named after
 * it, and none for schedules that have been taken out. Schedulers live in Redis, so they keep
 * running across restarts and only one job is added per tick however many replicas there are.
 */
@Injectable()
export class SchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    @Inject(POSTGRES_BACKUPS_QUEUE_CONFIG.backup.queueName)
    private readonly backupQueue: PostgresBackupsQueue<'backup'>,
    @Inject(POSTGRES_BACKUPS_QUEUE_CONFIG.check.queueName)
    private readonly checkQueue: PostgresBackupsQueue<'check'>,
    private readonly configService: BackupConfigService,
  ) {}

  async onApplicationBootstrap() {
    const { schedules, timezone } = this.configService.config;
    for (const schedule of schedules) {
      await this.backupQueue.upsertJobScheduler(
        schedule.name,
        { pattern: schedule.cron, tz: timezone },
        {
          name: POSTGRES_BACKUPS_QUEUE_CONFIG.backup.jobName,
          data: { schedule: schedule.name, trigger: 'schedule' },
          opts: BACKUP_JOB_OPTIONS,
        },
      );
    }

    const names = new Set(schedules.map(({ name }) => name));
    for (const scheduler of await this.backupQueue.getJobSchedulers()) {
      if (!names.has(scheduler.key)) {
        await this.backupQueue.removeJobScheduler(scheduler.key);
        this.logger.log(
          `Removed the "${scheduler.key}" schedule, which isn't in the config any more`,
        );
      }
    }

    await this.checkQueue.upsertJobScheduler(
      CHECK_SCHEDULER_ID,
      { every: CHECK_INTERVAL_MS },
      {
        name: POSTGRES_BACKUPS_QUEUE_CONFIG.check.jobName,
        data: {},
        opts: CHECK_JOB_OPTIONS,
      },
    );
  }

  /** When the schedule's next backup is due, or null if it has no scheduler. */
  public async nextRunAt(name: string): Promise<Date | null> {
    const scheduler = await this.backupQueue.getJobScheduler(name);
    return scheduler?.next ? new Date(scheduler.next) : null;
  }
}
