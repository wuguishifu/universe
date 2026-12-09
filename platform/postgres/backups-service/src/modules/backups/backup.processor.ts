import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { z } from 'zod';

import { DeadLetterService } from '@libs/nest-dead-letter';
import { UniverseProcessor } from '@libs/queue';
import {
  type BackupManifest,
  backupJobSchema,
  backupKeys,
  formatBytes,
  formatDuration,
  POSTGRES_BACKUPS_QUEUE_CONFIG,
  type PostgresBackupsJob,
  type PostgresBackupsJobResult,
} from '@platform/postgres-backups-contracts';

import { BackupConfigService } from '../../config/backup-config';
import { EnvironmentService } from '../../config/environment';

import { BackupInventoryService } from './backup-inventory.service';
import { BackupStore } from './backup-store';
import { CatalogService } from './catalog.service';
import { ChecksService } from './checks.service';
import { startPgDump, pgDumpVersion } from './pg-dump';
import { libpqEnvironment, pgDumpArgs, pgDumpMajor } from './pg-dump-args';
import { type NamedTable, selectTables } from './table-selection';

/**
 * Dumps the database into the bucket, under the schedule's prefix: the whole schema, with rows only
 * for the tables the config allows. The dump streams from pg_dump straight to the bucket, and a
 * manifest is written beside it once it's complete.
 *
 * One backup runs at a time (the worker's default concurrency of 1).
 */
@UniverseProcessor(POSTGRES_BACKUPS_QUEUE_CONFIG, 'backup')
export class BackupProcessor extends WorkerHost {
  private readonly logger = new Logger(BackupProcessor.name);
  private readonly pgEnvironment: Record<string, string>;

  constructor(
    private readonly environmentService: EnvironmentService,
    private readonly configService: BackupConfigService,
    private readonly catalog: CatalogService,
    private readonly store: BackupStore,
    private readonly inventory: BackupInventoryService,
    private readonly checks: ChecksService,
    private readonly deadLetters: DeadLetterService,
  ) {
    super();
    // Parsed here so a connection string pg_dump can't use stops the service at startup.
    this.pgEnvironment = libpqEnvironment(
      environmentService.environment.universeDbConnectionString,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): Promise<void> {
    return this.deadLetters.onFailed(job, error);
  }

  override async process(
    job: PostgresBackupsJob<'backup'>,
  ): Promise<PostgresBackupsJobResult<'backup'>> {
    const parsed = backupJobSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(
        `Invalid backup job:\n${z.prettifyError(parsed.error)}`,
      );
    }
    const { trigger } = parsed.data;
    const schedule = this.configService.schedule(parsed.data.schedule);
    if (!schedule) {
      // e.g. queued before the schedule was taken out of the config.
      throw new UnrecoverableError(
        `There's no "${parsed.data.schedule}" schedule in the backup config`,
      );
    }
    const { pgDumpPath, pgDumpTimeoutMinutes } =
      this.environmentService.environment;

    const startedAt = new Date();
    const version = await pgDumpVersion(pgDumpPath);
    const catalog = await this.catalog.read();
    const clientMajor = pgDumpMajor(version);
    if (clientMajor === null || clientMajor < catalog.serverMajor) {
      throw new UnrecoverableError(
        `${version} can't dump a Postgres ${catalog.serverMajor} server; it needs pg_dump ${catalog.serverMajor} or newer (build the image with PG_MAJOR=${catalog.serverMajor})`,
      );
    }

    const selection = selectTables(
      catalog.tables,
      catalog.foreignKeys,
      this.configService.config.tables,
    );
    // The tables were listed in a transaction of their own, so a table created since then is
    // dumped with its rows. It's in the next backup's unclassified list either way.
    const withoutData = [...selection.excluded, ...selection.unclassified];
    const { dumpKey, manifestKey } = backupKeys(
      schedule.prefix,
      catalog.database,
      startedAt,
    );

    this.logger.log(
      `Backing up ${catalog.database} to ${dumpKey}: rows of ${selection.withData.length} tables, ${withoutData.length} without`,
    );
    const dump = startPgDump({
      pgDumpPath,
      args: pgDumpArgs(withoutData),
      env: this.pgEnvironment,
      timeoutMs: pgDumpTimeoutMinutes * 60_000,
    });
    try {
      await this.store.upload(dumpKey, dump.body, {
        contentType: 'application/octet-stream',
        metadata: { schedule: schedule.name, trigger },
      });
    } catch (error) {
      dump.body.destroy();
      // pg_dump failing is what makes the upload fail, and its message says why.
      throw dump.failure() ?? error;
    } finally {
      this.inventory.invalidate();
    }
    const { sizeBytes, sha256 } = await dump.done;
    const finishedAt = new Date();

    const manifest: BackupManifest = {
      version: 1,
      schedule: schedule.name,
      trigger,
      database: catalog.database,
      dumpKey,
      sizeBytes,
      sha256,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      serverVersion: catalog.serverVersion,
      serverMajor: catalog.serverMajor,
      pgDumpVersion: version,
      extensions: catalog.extensions,
      tables: {
        withData: selection.withData.map(summary),
        excluded: selection.excluded.map(summary),
        unclassified: selection.unclassified.map(summary),
      },
      problems: selection.problems,
    };
    await this.store.putJson(manifestKey, manifest);
    this.inventory.invalidate();
    this.logger.log(
      `Backed up ${catalog.database} to ${dumpKey} (${formatBytes(sizeBytes)} in ${formatDuration(finishedAt.getTime() - startedAt.getTime())})`,
    );

    // The backup is done whatever the checks find; they also run on their own schedule.
    await this.checks.run().catch((error: unknown) => {
      this.logger.warn(
        `Checks after the backup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    return manifest;
  }
}

function summary({ name, estimatedRows, sizeBytes }: NamedTable) {
  return { name, estimatedRows, sizeBytes };
}
