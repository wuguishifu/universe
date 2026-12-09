import { Injectable } from '@nestjs/common';

import { createHash } from 'node:crypto';

import {
  formatBytes,
  formatDuration,
} from '@platform/postgres-backups-contracts';

import { BackupConfigService } from '../../config/backup-config';

import { AlertsService } from './alerts.service';
import { BackupInventoryService } from './backup-inventory.service';
import { CatalogService } from './catalog.service';
import { selectTables } from './table-selection';

/** Most table names an alert lists before "and N more". */
const MAX_LISTED = 8;

/**
 * Checks what could go wrong without a backup failing outright, and alerts:
 * - everything in the bucket adds up to `alerts.totalSizeWarning` or more;
 * - a schedule's latest backup is older than its `alertAfter`;
 * - tables in neither list, or a foreign key that would break a restore.
 *
 * A backup that fails outright is alerted on as a dead letter instead.
 */
@Injectable()
export class ChecksService {
  /** A schedule with no backups yet counts from here, so a fresh start doesn't alert at once. */
  private readonly startedAt = Date.now();

  constructor(
    private readonly configService: BackupConfigService,
    private readonly inventory: BackupInventoryService,
    private readonly catalog: CatalogService,
    private readonly alerts: AlertsService,
  ) {}

  /** Runs every check, even if one fails. Throws the first failure afterwards. */
  public async run(): Promise<void> {
    const results = await Promise.allSettled([
      this.checkStorage(),
      this.checkTables(),
    ]);
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (failed) throw failed.reason;
  }

  /** The time since `startedAt` a schedule with no backups is judged by. */
  public get serviceStartedAt() {
    return this.startedAt;
  }

  private async checkStorage(): Promise<void> {
    const { config } = this.configService;
    const inventory = await this.inventory.inventory();

    const warnAt = config.alerts.totalSizeWarning;
    if (warnAt !== undefined && inventory.totalBytes >= warnAt) {
      const byPrefix = config.schedules.map(
        ({ name, prefix }) =>
          `${prefix} ${formatBytes(inventory.bySchedule.get(name)?.bytes ?? 0)}`,
      );
      if (inventory.other.objects > 0) {
        byPrefix.push(`other ${formatBytes(inventory.other.bytes)}`);
      }
      await this.alerts.raise('total-size', {
        title: `Backups are using ${formatBytes(inventory.totalBytes)}`,
        body: `The backup bucket holds ${inventory.objectCount} objects, over the ${formatBytes(warnAt)} warning (${byPrefix.join(', ')}).`,
      });
    } else {
      await this.alerts.clear('total-size');
    }

    const now = Date.now();
    for (const schedule of config.schedules) {
      if (schedule.alertAfterMs === null) continue;
      const latest = inventory.bySchedule.get(schedule.name)?.backups[0];
      const since = latest?.lastModified.getTime() ?? this.startedAt;
      const id = `stale:${schedule.name}`;
      if (now - since <= schedule.alertAfterMs) {
        await this.alerts.clear(id);
        continue;
      }
      await this.alerts.raise(id, {
        title: `No ${schedule.name} backup in ${formatDuration(now - since)}`,
        body: latest
          ? `The latest is ${latest.key}. Backups under ${schedule.prefix} are expected at least every ${formatDuration(schedule.alertAfterMs)}.`
          : `There are none under ${schedule.prefix} yet. They're expected at least every ${formatDuration(schedule.alertAfterMs)}.`,
        priority: 'high',
      });
    }
  }

  private async checkTables(): Promise<void> {
    const catalog = await this.catalog.read();
    const selection = selectTables(
      catalog.tables,
      catalog.foreignKeys,
      this.configService.config.tables,
    );

    if (selection.unclassified.length > 0) {
      // A partition is only unclassified if its root is, so name the root: one pattern for it
      // covers every partition.
      const names = [
        ...new Set(
          selection.unclassified.map(({ name, partitionOf }) =>
            partitionOf ? `${partitionOf.schema}.${partitionOf.table}` : name,
          ),
        ),
      ];
      await this.alerts.raise(
        'unclassified',
        {
          title: `${names.length} ${names.length === 1 ? "table isn't" : "tables aren't"} in the backup config`,
          body: `Their rows aren't backed up. Add them to tables.include or tables.exclude: ${listed(names)}.`,
        },
        digest(names),
      );
    } else {
      await this.alerts.clear('unclassified');
    }
    if (selection.problems.length > 0) {
      await this.alerts.raise(
        'problems',
        {
          title: 'The backup config has problems',
          body: listed(selection.problems, ' '),
        },
        digest(selection.problems),
      );
    } else {
      await this.alerts.clear('problems');
    }
  }
}

/** A short ID for a list, so the alert repeats when the list changes. */
function digest(items: string[]): string {
  return createHash('sha256')
    .update(items.join('\n'))
    .digest('hex')
    .slice(0, 16);
}

function listed(items: string[], separator = ', '): string {
  const shown = items.slice(0, MAX_LISTED).join(separator);
  return items.length > MAX_LISTED
    ? `${shown}${separator}and ${items.length - MAX_LISTED} more`
    : shown;
}
