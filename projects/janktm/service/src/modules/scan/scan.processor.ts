import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import type { FunctionReturnType } from 'convex/server';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';
import { api, type Id } from '@platform/convex-contracts';

import { EnvironmentService } from '../../config/environment';
import {
  JANKTM_QUEUE_CONFIG,
  type JanktmJob,
  MISSING_KEYS_LISTED,
  type ScanResult,
} from '../../queues/queue';
import { ConvexService } from '../common/convex.service';
import { withoutUndefined } from '../common/without-undefined';
import {
  type AlbumItem,
  groupIntoAlbums,
  isAlbumName,
  type ListedObject,
} from '../media/album-objects';
import { ProcessingService } from '../processing/processing.service';

import { MetadataService } from './metadata.service';

type ImportedPage = FunctionReturnType<typeof api.album.scan.importedItems>;

/** Items per diff/upsert round trip to Convex. */
const BATCH = 100;
/** Imported items per page when looking for missing ones. */
const IMPORTED_PAGE = 500;
/** Items per prune round trip to Convex (at most `deleteItems`'s limit). */
const PRUNE_BATCH = 200;

type MissingItem = { itemId: Id<'albumItems'>; key: string };

/**
 * Imports the originals bucket (or one folder of it) into Convex, which owns the album from there:
 * new files are added to their folder's album, imported items are kept in step with their files
 * (matched by key, whichever album they're in now), and new or changed ones are queued for
 * processing. Imported items whose files are gone are reported, and only deleted with `prune`.
 */
@UniverseProcessor(JANKTM_QUEUE_CONFIG, 'scan')
export class ScanProcessor extends WorkerHost {
  private readonly logger = new Logger(ScanProcessor.name);

  constructor(
    private readonly s3: S3Service,
    private readonly convex: ConvexService,
    private readonly metadata: MetadataService,
    private readonly processing: ProcessingService,
    private readonly environmentService: EnvironmentService,
  ) {
    super();
  }

  override async process(job: JanktmJob<'scan'>): Promise<ScanResult> {
    const { album: onlyAlbum, prune = false } = job.data;
    if (onlyAlbum !== undefined && !isAlbumName(onlyAlbum)) {
      // Missing items are looked for under the folder, so "A/sub" would find A's other files.
      throw new UnrecoverableError(`Not an album folder: ${onlyAlbum}`);
    }
    const bucket = this.environmentService.environment.albumOriginalsBucket;
    const result: ScanResult = {
      folders: 0,
      items: 0,
      added: 0,
      queued: 0,
      skipped: 0,
      missing: 0,
      missingKeys: [],
      pruned: 0,
      warnings: {},
    };

    const objects: ListedObject[] = [];
    for await (const page of this.s3.listObjects({
      bucket,
      prefix: onlyAlbum ? `${onlyAlbum}/` : undefined,
    })) {
      for (const object of page) {
        objects.push({
          key: object.key,
          etag: object.etag,
          sizeBytes: object.sizeBytes,
          lastModified: object.lastModified?.getTime(),
        });
      }
    }
    const { albums: folders } = groupIntoAlbums(bucket, objects);
    const total = [...folders.values()].reduce(
      (n, items) => n + items.length,
      0,
    );
    this.logger.log(
      `Scanning ${total} items in ${folders.size} folders${onlyAlbum ? ` (${onlyAlbum})` : ''}`,
    );

    const progress = () =>
      job.updateProgress({
        ...result,
        total,
        missingKeys: result.missingKeys.length,
        warnings: Object.keys(result.warnings).length,
      });

    const listed = new Set<string>();
    for (const [prefix, items] of [...folders].sort(([a], [b]) =>
      a < b ? -1 : 1,
    )) {
      for (const item of items) listed.add(item.original.key);
      for (let i = 0; i < items.length; i += BATCH) {
        await this.scanBatch(bucket, prefix, items.slice(i, i + BATCH), result);
        await progress();
      }
      result.folders++;
    }

    const missing = await this.findMissing(bucket, onlyAlbum, listed);
    result.missing = missing.length;
    result.missingKeys = missing
      .slice(0, MISSING_KEYS_LISTED)
      .map(({ key }) => key);
    if (prune && missing.length > 0) {
      if (objects.length === 0) {
        // A misconfigured bucket lists nothing too, and pruning would empty the album. To prune
        // a folder that's really gone, run a full scan.
        throw new UnrecoverableError(
          `Listed nothing in ${bucket}${onlyAlbum ? ` under ${onlyAlbum}/` : ''}, so not pruning ${missing.length} items`,
        );
      }
      result.pruned = await this.prune(missing);
    }

    await progress();
    this.logger.log(
      `Scan done: ${JSON.stringify({ ...result, missingKeys: undefined, warnings: Object.keys(result.warnings).length })}`,
    );
    return result;
  }

  private async scanBatch(
    bucket: string,
    prefix: string,
    items: AlbumItem[],
    result: ScanResult,
  ): Promise<void> {
    const diff = await this.convex.query(api.album.scan.diffItems, {
      items: items.map(toScanned),
    });
    const stateOf = new Map(diff.map(({ key, state }) => [key, state]));
    const state = (item: AlbumItem) => stateOf.get(item.original.key);

    const toRead = items.filter(
      (item) => state(item) === 'new' || state(item) === 'changed',
    );
    const metadata = await mapConcurrent(
      toRead,
      this.environmentService.environment.albumScanConcurrency,
      async (item) => ({ item, ...(await this.metadata.read(prefix, item)) }),
    );
    const changed = metadata.map(
      ({ item, media, takenAt, takenAtSource, warning }) => {
        if (warning) result.warnings[item.original.key] = warning;
        return { ...toScanned(item), media, takenAt, takenAtSource };
      },
    );
    const unchanged = items
      .filter((item) => state(item) === 'unchanged')
      .map((item) => item.original.key);

    const { toQueue, added } = await this.convex.mutation(
      api.album.scan.upsertItems,
      { prefix, bucket, changed, unchanged },
    );
    result.items += items.length;
    result.added += added;
    result.skipped += items.filter((item) => state(item) === 'managed').length;
    result.queued += await this.processing.enqueue(toQueue);
  }

  /** The imported items under what was scanned whose originals weren't listed. */
  private async findMissing(
    bucket: string,
    prefix: string | undefined,
    listed: Set<string>,
  ): Promise<MissingItem[]> {
    const missing: MissingItem[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page: ImportedPage = await this.convex.query(
        api.album.scan.importedItems,
        withoutUndefined({
          bucket,
          prefix,
          paginationOpts: { numItems: IMPORTED_PAGE, cursor },
        }),
      );
      for (const item of page.page) {
        if (!listed.has(item.key)) missing.push(item);
      }
      if (page.isDone) return missing;
      cursor = page.continueCursor;
    }
  }

  /** Deletes missing items and their derivatives. */
  private async prune(missing: MissingItem[]): Promise<number> {
    const bucket = this.environmentService.environment.albumDerivedBucket;
    let deleted = 0;
    for (let i = 0; i < missing.length; i += PRUNE_BATCH) {
      const items = missing.slice(i, i + PRUNE_BATCH);
      // Files first: if this fails, the items are still there to find next time.
      for (const { itemId } of items) {
        await this.s3.deletePrefix({ bucket, prefix: `${itemId}/` });
      }
      const result = await this.convex.mutation(api.album.scan.deleteItems, {
        items,
      });
      deleted += result.deleted;
    }
    return deleted;
  }
}

/** What Convex's scan functions take for an item. */
function toScanned({ path, kind, original, motion }: AlbumItem) {
  const fileName = path.slice(path.lastIndexOf('/') + 1);
  return motion
    ? { fileName, kind, original, motion }
    : { fileName, kind, original };
}

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const entries = items.entries();
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      // One iterator for every worker, so each item is taken once.
      for (const [i, item] of entries) results[i] = await fn(item);
    },
  );
  await Promise.all(workers);
  return results;
}
