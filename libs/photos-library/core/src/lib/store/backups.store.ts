import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lt, ne, type SQL } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { RetryBackupsSelector } from '@libs/photos-library-contracts';

import type { BackupInput } from '../common/album-types';
import { LibraryTables } from '../tables';

import { type Db, isUuid, type ItemRow } from './db';

/**
 * How long a backup can stay `queued` before a retry counts it as stuck. Generous, so a backup
 * that's just slow (a big video, or a backlog) isn't queued a second time while it runs.
 */
const STUCK_AFTER_MS = 24 * 60 * 60 * 1000;
/** Items read per call. */
const RETRY_PAGE = 100;

export type BackupResult = {
  bucket: string;
  key: string;
  versionId: string | null;
  checksumCrc64nvme: string;
  sizeBytes: number;
  storageClass: string;
};

@Injectable()
export class BackupsStore {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly t: LibraryTables,
  ) {}

  /** Saves where an item's backup went. A later backup of the same item replaces it. */
  public async record(itemId: string, backup: BackupResult): Promise<void> {
    const { itemBackups } = this.t;
    const values = {
      status: 'done' as const,
      ...backup,
      backedUpAt: new Date(),
      error: null,
      failedAt: null,
    };
    await this.db
      .insert(itemBackups)
      .values({ itemId, ...values })
      .onConflictDoUpdate({ target: itemBackups.itemId, set: values })
      // The item may have been deleted since.
      .catch(ignoreMissingItem);
  }

  /** Records that an item's backup failed, unless one has succeeded meanwhile. */
  public async fail(itemId: string, error: string): Promise<void> {
    const { itemBackups } = this.t;
    await this.db
      .update(itemBackups)
      .set({
        status: 'failed',
        error: error.slice(0, 4000),
        failedAt: new Date(),
      })
      .where(
        and(eq(itemBackups.itemId, itemId), ne(itemBackups.status, 'done')),
      );
  }

  /**
   * A page of items whose backups to queue again, and the cursor for the next: pass it back until
   * it's null. By `itemIds` (one page, whatever their backups' status), every `failed` one, or
   * every `stuck` one (`queued` for over a day: never queued, or never reported back).
   */
  public async toRetry(
    selector: RetryBackupsSelector,
    after: string | null,
  ): Promise<{ toBackup: BackupInput[]; next: string | null }> {
    const { items, itemBackups, columns } = this.t;
    if ('itemIds' in selector) {
      const ids = [...new Set(selector.itemIds)].filter(isUuid);
      if (ids.length === 0) return { toBackup: [], next: null };
      const rows = await this.db
        .select(columns.items)
        .from(items)
        .where(inArray(items.id, ids));
      return { toBackup: rows.map(toBackupInput), next: null };
    }

    const where: (SQL | undefined)[] = [
      after ? gt(items.id, after) : undefined,
    ];
    if ('failed' in selector) {
      where.push(eq(itemBackups.status, 'failed'));
    } else {
      where.push(
        eq(itemBackups.status, 'queued'),
        lt(itemBackups.queuedAt, new Date(Date.now() - STUCK_AFTER_MS)),
      );
    }
    const rows = await this.db
      .select({ item: columns.items })
      .from(items)
      .innerJoin(itemBackups, eq(itemBackups.itemId, items.id))
      .where(and(...where))
      .orderBy(asc(items.id))
      .limit(RETRY_PAGE);
    const last = rows.at(-1);
    return {
      toBackup: rows.map(({ item }) => toBackupInput(item)),
      next: rows.length < RETRY_PAGE || !last ? null : last.item.id,
    };
  }
}

/** Marks an item's backup as queued, before it's queued, so one that never gets there is found. */
export async function queueBackup(
  { itemBackups }: LibraryTables,
  tx: Db,
  item: ItemRow,
): Promise<BackupInput> {
  const values = {
    status: 'queued' as const,
    queuedAt: new Date(),
    error: null,
    failedAt: null,
  };
  await tx
    .insert(itemBackups)
    .values({ itemId: item.id, ...values })
    .onConflictDoUpdate({ target: itemBackups.itemId, set: values });
  return toBackupInput(item);
}

export function toBackupInput(item: ItemRow): BackupInput {
  return {
    itemId: item.id,
    original: {
      bucket: item.originalBucket,
      key: item.originalKey,
      sizeBytes: item.originalSizeBytes,
    },
    checksumCrc64nvme: item.checksumCrc64nvme,
  };
}

/** A foreign key violation: the row's item is gone. */
function ignoreMissingItem(error: unknown): void {
  const cause = error instanceof Error ? error.cause : undefined;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause
      ? cause.code
      : undefined;
  if (code !== '23503') throw error;
}
