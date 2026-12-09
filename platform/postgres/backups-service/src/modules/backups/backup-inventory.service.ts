import { Injectable, Logger } from '@nestjs/common';

import {
  type BackupManifest,
  backupManifestSchema,
  DUMP_EXTENSION,
  manifestKeyFor,
  type StoredBackup,
} from '@platform/postgres-backups-contracts';

import { BackupConfigService } from '../../config/backup-config';

import { BackupStore, type StoredObject } from './backup-store';

/** How long a listing of the bucket is reused, so the page's requests share one. */
const LISTING_TTL_MS = 15_000;

export type PrefixUsage = { bytes: number; objects: number };

export type Inventory = {
  totalBytes: number;
  objectCount: number;
  /** By schedule name. */
  bySchedule: Map<string, PrefixUsage & { backups: StoredObject[] }>;
  /** Objects under no schedule's prefix. */
  other: PrefixUsage;
};

/** What's in the bucket, grouped by schedule. */
@Injectable()
export class BackupInventoryService {
  private readonly logger = new Logger(BackupInventoryService.name);
  private listing: { at: number; objects: Promise<StoredObject[]> } | null =
    null;
  /** Manifests never change once written, so each is fetched once. */
  private readonly manifests = new Map<string, BackupManifest>();

  constructor(
    private readonly store: BackupStore,
    private readonly configService: BackupConfigService,
  ) {}

  /** Forgets the cached listing, e.g. after writing a backup. */
  public invalidate() {
    this.listing = null;
  }

  public async inventory(): Promise<Inventory> {
    const objects = await this.list();
    const keys = new Set(objects.map(({ key }) => key));
    const schedules = this.configService.config.schedules;
    const bySchedule: Inventory['bySchedule'] = new Map(
      schedules.map(({ name }) => [
        name,
        { bytes: 0, objects: 0, backups: [] },
      ]),
    );
    const other = { bytes: 0, objects: 0 };

    let totalBytes = 0;
    for (const object of objects) {
      totalBytes += object.sizeBytes;
      const schedule = schedules.find(({ prefix }) =>
        object.key.startsWith(prefix),
      );
      const usage = schedule ? bySchedule.get(schedule.name) : undefined;
      if (!usage) {
        other.bytes += object.sizeBytes;
        other.objects += 1;
        continue;
      }
      usage.bytes += object.sizeBytes;
      usage.objects += 1;
      // A backup is complete once its manifest is written, which happens after the dump.
      if (
        object.key.endsWith(DUMP_EXTENSION) &&
        keys.has(manifestKeyFor(object.key))
      ) {
        usage.backups.push(object);
      }
    }
    for (const usage of bySchedule.values()) {
      usage.backups.sort((a, b) => b.key.localeCompare(a.key));
    }
    return { totalBytes, objectCount: objects.length, bySchedule, other };
  }

  /** Every dump under a schedule's prefix with its manifest, newest first. */
  public async backups(): Promise<StoredBackup[]> {
    const objects = await this.list();
    const keys = new Set(objects.map(({ key }) => key));
    const schedules = this.configService.config.schedules;

    const dumps = objects
      .filter(({ key }) => key.endsWith(DUMP_EXTENSION))
      .map((object) => ({
        object,
        schedule:
          schedules.find(({ prefix }) => object.key.startsWith(prefix))?.name ??
          null,
      }))
      .filter(({ schedule }) => schedule !== null);

    const backups = await Promise.all(
      dumps.map(async ({ object, schedule }) => {
        const manifestKey = manifestKeyFor(object.key);
        return {
          key: object.key,
          schedule,
          sizeBytes: object.sizeBytes,
          createdAt: object.lastModified.toISOString(),
          manifest: keys.has(manifestKey)
            ? await this.manifest(manifestKey)
            : null,
        };
      }),
    );

    // Manifests of backups the bucket has since expired aren't needed again.
    for (const key of this.manifests.keys()) {
      if (!keys.has(key)) this.manifests.delete(key);
    }
    return backups.sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || b.key.localeCompare(a.key),
    );
  }

  private list(): Promise<StoredObject[]> {
    if (!this.listing || Date.now() - this.listing.at > LISTING_TTL_MS) {
      const objects = this.store.listAll();
      this.listing = { at: Date.now(), objects };
      // A failed listing isn't kept, so the next call tries again.
      objects.catch(() => {
        if (this.listing?.objects === objects) this.listing = null;
      });
    }
    return this.listing.objects;
  }

  private async manifest(key: string): Promise<BackupManifest | null> {
    const cached = this.manifests.get(key);
    if (cached) return cached;
    const parsed = backupManifestSchema.safeParse(
      await this.store.getJson(key),
    );
    if (!parsed.success) {
      this.logger.warn(
        `${key} isn't a backup manifest; showing it without one`,
      );
      return null;
    }
    this.manifests.set(key, parsed.data);
    return parsed.data;
  }
}
