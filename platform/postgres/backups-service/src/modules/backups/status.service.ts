import { Inject, Injectable } from '@nestjs/common';
import { type Job, type JobType } from 'bullmq';

import {
  backupJobSchema,
  backupManifestSchema,
  type Overview,
  POSTGRES_BACKUPS_QUEUE_CONFIG,
  type PostgresBackupsQueue,
  type Run,
  type StoredBackup,
  type TablesReport,
} from '@platform/postgres-backups-contracts';

import { BackupConfigService } from '../../config/backup-config';
import { EnvironmentService } from '../../config/environment';

import { BackupInventoryService } from './backup-inventory.service';
import { BackupStore } from './backup-store';
import { CatalogService } from './catalog.service';
import { ChecksService } from './checks.service';
import { BACKUP_JOB_OPTIONS } from './job-options';
import { libpqEnvironment } from './pg-dump-args';
import { SchedulesService } from './schedules.service';
import { selectTables } from './table-selection';

/** Runs shown, newest first. */
const MAX_RUNS = 50;

/** What the page shows. */
@Injectable()
export class StatusService {
  private readonly database: string;

  constructor(
    @Inject(POSTGRES_BACKUPS_QUEUE_CONFIG.backup.queueName)
    private readonly backupQueue: PostgresBackupsQueue<'backup'>,
    private readonly environmentService: EnvironmentService,
    private readonly configService: BackupConfigService,
    private readonly inventory: BackupInventoryService,
    private readonly store: BackupStore,
    private readonly catalog: CatalogService,
    private readonly checks: ChecksService,
    private readonly schedules: SchedulesService,
  ) {
    // From the connection string, so the page doesn't need the database to be up.
    this.database =
      libpqEnvironment(
        environmentService.environment.universeDbConnectionString,
      )['PGDATABASE'] ?? '';
  }

  public async overview(): Promise<Overview> {
    const { config } = this.configService;
    const inventory = await this.inventory.inventory();
    const now = Date.now();

    const schedules = await Promise.all(
      config.schedules.map(async (schedule) => {
        const usage = inventory.bySchedule.get(schedule.name);
        const latest = usage?.backups[0];
        const since =
          latest?.lastModified.getTime() ?? this.checks.serviceStartedAt;
        const nextRunAt = await this.schedules.nextRunAt(schedule.name);
        return {
          name: schedule.name,
          cron: schedule.cron,
          timezone: config.timezone,
          prefix: schedule.prefix,
          alertAfterMs: schedule.alertAfterMs,
          nextRunAt: nextRunAt?.toISOString() ?? null,
          latestBackupAt: latest?.lastModified.toISOString() ?? null,
          backupCount: usage?.backups.length ?? 0,
          bytes: usage?.bytes ?? 0,
          stale:
            schedule.alertAfterMs !== null &&
            now - since > schedule.alertAfterMs,
        };
      }),
    );

    return {
      database: this.database,
      bucket: this.store.bucket,
      storage: {
        totalBytes: inventory.totalBytes,
        objectCount: inventory.objectCount,
        warnAtBytes: config.alerts.totalSizeWarning ?? null,
        prefixes: config.schedules.map(({ name, prefix }) => ({
          prefix,
          bytes: inventory.bySchedule.get(name)?.bytes ?? 0,
          objects: inventory.bySchedule.get(name)?.objects ?? 0,
        })),
        other: inventory.other,
      },
      schedules,
      version: this.environmentService.environment.version,
    };
  }

  public backups(): Promise<StoredBackup[]> {
    return this.inventory.backups();
  }

  public async runs(): Promise<Run[]> {
    const byState: [JobType, Run['state'] | null][] = [
      ['active', 'active'],
      ['waiting', 'waiting'],
      ['prioritized', 'waiting'],
      // Delayed jobs are either retries waiting out their backoff, or a scheduler's next run,
      // which the overview already shows.
      ['delayed', null],
      ['completed', 'completed'],
      ['failed', 'failed'],
    ];
    const runs: Run[] = [];
    for (const [type, state] of byState) {
      const jobs = await this.backupQueue.getJobs([type], 0, MAX_RUNS - 1);
      for (const job of jobs) {
        if (!job) continue;
        const run = toRun(
          job,
          state ?? (job.attemptsMade > 0 ? 'retrying' : null),
        );
        if (run) runs.push(run);
      }
    }
    // A scheduler adds each job when the one before it runs, so its createdAt is long before it
    // starts; order by when runs started instead.
    const startOf = (run: Run) => run.startedAt ?? run.createdAt;
    return runs
      .sort((a, b) => startOf(b).localeCompare(startOf(a)))
      .slice(0, MAX_RUNS);
  }

  /** Queues a backup into `schedule`'s prefix. Null if there's no such schedule. */
  public async startRun(schedule: string): Promise<string | null> {
    if (!this.configService.schedule(schedule)) return null;
    const job = await this.backupQueue.add(
      POSTGRES_BACKUPS_QUEUE_CONFIG.backup.jobName,
      { schedule, trigger: 'manual' },
      BACKUP_JOB_OPTIONS,
    );
    if (!job.id) throw new Error('BullMQ added the job without an ID');
    return job.id;
  }

  public async tables(): Promise<TablesReport> {
    const catalog = await this.catalog.read();
    const selection = selectTables(
      catalog.tables,
      catalog.foreignKeys,
      this.configService.config.tables,
    );
    const status = (
      names: { name: string }[],
      value: 'data' | 'excluded' | 'unclassified',
    ) => names.map(({ name }) => [name, value] as const);
    const statuses = new Map([
      ...status(selection.withData, 'data'),
      ...status(selection.excluded, 'excluded'),
      ...status(selection.unclassified, 'unclassified'),
    ]);
    return {
      tables: catalog.tables.map(
        ({ schema, table, estimatedRows, sizeBytes }) => {
          const name = `${schema}.${table}`;
          return {
            name,
            status: statuses.get(name) ?? 'unclassified',
            estimatedRows,
            sizeBytes,
          };
        },
      ),
      problems: selection.problems,
    };
  }
}

function toRun(job: Job, state: Run['state'] | null): Run | null {
  const data = backupJobSchema.safeParse(job.data);
  if (!state || !data.success || !job.id) return null;
  const result = backupManifestSchema.safeParse(job.returnvalue);
  const iso = (ms: number | undefined) =>
    ms ? new Date(ms).toISOString() : null;
  return {
    id: job.id,
    schedule: data.data.schedule,
    trigger: data.data.trigger,
    state,
    createdAt: new Date(job.timestamp).toISOString(),
    startedAt: iso(job.processedOn),
    finishedAt:
      state === 'completed' || state === 'failed' ? iso(job.finishedOn) : null,
    attemptsMade: job.attemptsMade,
    error: job.failedReason || null,
    dumpKey: result.success ? result.data.dumpKey : null,
    sizeBytes: result.success ? result.data.sizeBytes : null,
  };
}
