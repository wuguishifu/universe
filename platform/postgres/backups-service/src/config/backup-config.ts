import { Injectable, Logger, Module } from '@nestjs/common';
import { parse } from 'yaml';
import { z } from 'zod';

import { readFileSync } from 'node:fs';

import { type BackupConfig, backupConfigSchema } from './backup-config.schema';
import { EnvironmentService } from './environment';

export type { BackupConfig, BackupSchedule } from './backup-config.schema';

/**
 * The tables, schedules and alerts from `BACKUP_CONFIG_PATH`. Read once at startup, so a bad file
 * stops the service before it schedules anything; restart it to pick up changes.
 */
@Injectable()
export class BackupConfigService {
  public readonly config: BackupConfig;

  constructor(environmentService: EnvironmentService) {
    const path = environmentService.environment.backupConfigPath;
    let raw: unknown;
    try {
      raw = parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(
        `Couldn't read the backup config at ${path}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    const parsed = backupConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(
        `Invalid backup config at ${path}:\n${z.prettifyError(parsed.error)}`,
      );
    }
    this.config = parsed.data;
    new Logger(BackupConfigService.name).log(
      `Schedules: ${this.config.schedules.map(({ name, cron, prefix }) => `${name} (${cron} → ${prefix})`).join(', ')}`,
    );
  }

  public schedule(name: string) {
    return this.config.schedules.find((schedule) => schedule.name === name);
  }
}

@Module({
  providers: [BackupConfigService],
  exports: [BackupConfigService],
})
export class BackupConfigModule {}
