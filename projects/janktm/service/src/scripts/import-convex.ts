/* eslint-disable no-console -- a command-line script */

/**
 * Moves the album from a Convex export into the `janktm_album` Postgres schema, once, while
 * janktm-service is stopped and its queues are empty:
 *
 *   nx convex convex-app -- export --prod --path <export>.zip   (then unzip it)
 *   nx import-convex janktm-service --args="<export dir>"
 *   nx import-convex janktm-service --args="<export dir> --verify"   (only compare)
 *   nx import-convex janktm-service --args="<export dir> --compute-checksums"
 *
 * The export directory is absolute, or relative to projects/janktm/service.
 *
 * It reads only the export's album tables, refuses while janktm-service still has work in Convex
 * (uploads to promote, tasks to do), and refuses once the schema has any albums. It writes
 * everything in one transaction, then compares Postgres with the export and exits non-zero if
 * anything differs. See convex-album-import.ts for how documents become rows.
 *
 * - Rows get UUIDv7s made from their `_creationTime`, in the same order, and keep their Convex ID
 *   as `legacy_id`, for redirecting old links. S3 keys keep the Convex IDs they were made with.
 * - Items Convex had as duplicates aren't imported, nor items with the same file as an earlier one
 *   of their album. Both are listed with their objects, to delete by hand.
 * - Upload rows aren't imported, only who uploaded each item. Albums' counts aren't either: they're
 *   counted from items now.
 * - Every item needs its original's CRC64NVME, which uploads from before checksums lack. With
 *   `--compute-checksums`, those originals are read from S3 (S3_* from .env.local) and checksummed.
 *
 * Uses UNIVERSE_DB_CONNECTION_STRING (from .env.local). Anywhere but localhost it also needs
 * `--yes`.
 */
import { Crc64Nvme } from '@aws-sdk/checksums/crc';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { count, eq, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';

import {
  albumAlbums,
  albumDerivatives,
  albumItemBackups,
  albumItemJobs,
  albumItems,
  albumPendingDeletes,
} from '@projects/janktm-db-schema';

import {
  type ConvexAlbum,
  type ConvexAlbumExport,
  type ConvexItem,
  type ConvexTask,
  type ConvexUpload,
  type ImportPlan,
  type LeftOutItem,
  planImport,
} from './convex-album-import';

const BATCH = 1000;

type Db = PostgresJsDatabase;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    verify: { type: 'boolean', default: false },
    'compute-checksums': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});

async function main() {
  const [exportDir] = positionals;
  if (!exportDir) {
    throw new Error(
      'Pass the unzipped Convex export: nx import-convex janktm-service --args="<dir>"',
    );
  }

  // `nx import-convex` runs from the project directory, where `nx setup environment` writes it.
  const envFile = resolve('.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const connectionString = process.env.UNIVERSE_DB_CONNECTION_STRING;
  if (!connectionString) {
    throw new Error(
      'UNIVERSE_DB_CONNECTION_STRING is not set. Run `nx setup environment` first.',
    );
  }
  const target = new URL(connectionString);
  // URL keeps an IPv6 host's brackets.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if (!local && !values.yes) {
    throw new Error(
      `${target.hostname}${target.pathname} isn't local: pass --yes to use it`,
    );
  }

  const data = readExport(resolve(exportDir));
  if (values['compute-checksums']) await computeMissingChecksums(data);
  const plan = planImport(data);
  const client = postgres(connectionString, { max: 1 });
  const db = drizzle(client);
  try {
    console.log(`Database: ${target.hostname}${target.pathname}`);
    console.log(
      `Export: ${data.albums.length} albums, ${data.items.length} items, ${data.uploads.length} uploads, ${data.tasks.length} tasks`,
    );
    if (!values.verify) await importAll(db, plan);
    printReport(plan);
    const problems = await verify(db, data, plan);
    if (problems.length > 0) {
      console.error(`\n${problems.length} differences:`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log('\nPostgres matches the export.');
    }
  } finally {
    await client.end();
  }
}

function readExport(dir: string): ConvexAlbumExport {
  const table = <T>(name: string): T[] => {
    const file = join(dir, name, 'documents.jsonl');
    if (!existsSync(file)) {
      throw new Error(`${file} is missing: is ${dir} an unzipped export?`);
    }
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.trim())
      .map((line): T => JSON.parse(line));
  };
  return {
    albums: table<ConvexAlbum>('albumAlbums'),
    items: table<ConvexItem>('albumItems'),
    uploads: table<ConvexUpload>('albumUploads'),
    tasks: table<ConvexTask>('albumTasks'),
  };
}

/**
 * Fills in the checksums items lack (uploads from before checksums) by reading their originals
 * from S3, a chunk at a time. Each original must still be the size its item says.
 */
async function computeMissingChecksums(data: ConvexAlbumExport) {
  const missing = data.items.filter(
    (item) => item.status !== 'duplicate' && !item.checksumCrc64nvme,
  );
  if (missing.length === 0) return;
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set, for --compute-checksums`);
    return value;
  };
  const s3 = new S3Client({
    endpoint: env('S3_ENDPOINT'),
    region: env('S3_REGION'),
    credentials: {
      accessKeyId: env('S3_ACCESS_KEY_ID'),
      secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
    },
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    // Garage serves a multipart object's composite checksum as the whole object's.
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  try {
    for (const item of missing) {
      const { bucket, key, sizeBytes } = item.original;
      const response = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (!response.Body) throw new Error(`${bucket}/${key} has no body`);
      const crc = new Crc64Nvme();
      let read = 0;
      const reader = response.Body.transformToWebStream().getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        crc.update(value);
        read += value.byteLength;
      }
      if (read !== Math.round(sizeBytes)) {
        throw new Error(
          `${bucket}/${key} is ${read} bytes, but item ${item._id} says ${sizeBytes}`,
        );
      }
      item.checksumCrc64nvme = Buffer.from(await crc.digest()).toString(
        'base64',
      );
      console.log(
        `Checksummed ${bucket}/${key} (${item._id}): ${item.checksumCrc64nvme}`,
      );
    }
  } finally {
    s3.destroy();
  }
}

async function importAll(db: Db, plan: ImportPlan) {
  await db.transaction(async (tx) => {
    const [albums] = await tx.select({ n: count() }).from(albumAlbums);
    if ((albums?.n ?? 0) > 0) {
      throw new Error(
        'The janktm_album schema already has albums: nothing was imported',
      );
    }

    // Albums point at their covers, which have to be inserted after them.
    await insertAll(
      tx,
      albumAlbums,
      plan.albums.map((album) => ({ ...album, coverItemId: null })),
    );
    await insertAll(tx, albumItems, plan.items);
    await insertAll(tx, albumDerivatives, plan.derivatives);
    await insertAll(tx, albumItemJobs, plan.itemJobs);
    await insertAll(tx, albumItemBackups, plan.itemBackups);
    await insertAll(tx, albumPendingDeletes, plan.pendingDeletes);

    // Last, since inserting ready items moved each album's updated_at to now.
    for (const album of plan.albums) {
      await tx
        .update(albumAlbums)
        .set({
          coverItemId: album.coverItemId ?? null,
          updatedAt: plan.albumUpdatedAt.get(album.id),
        })
        .where(eq(albumAlbums.id, album.id));
    }
  });
  console.log(
    `Imported ${plan.albums.length} albums, ${plan.items.length} items, ${plan.derivatives.length} derivatives, ${plan.itemJobs.length} jobs, ${plan.itemBackups.length} backups, ${plan.pendingDeletes.length} pending deletes`,
  );
}

async function insertAll<T extends Record<string, unknown>>(
  tx: Tx,
  table: Parameters<Db['insert']>[0],
  rows: T[],
) {
  for (let i = 0; i < rows.length; i += BATCH) {
    await tx.insert(table).values(rows.slice(i, i + BATCH));
  }
}

function printReport({ report }: ImportPlan) {
  const printLeftOut = (title: string, items: LeftOutItem[]) => {
    if (items.length === 0) return;
    console.log(`\n${title} (${items.length}):`);
    for (const item of items) {
      const instead = item.keptInstead ? `, kept ${item.keptInstead}` : '';
      console.log(
        `  ${item.album}/${item.fileName} (${item.convexId}${instead})`,
      );
      for (const object of item.objects) console.log(`    ${object}`);
    }
  };
  printLeftOut(
    'Duplicates, not imported: delete their objects by hand',
    report.duplicates,
  );
  printLeftOut(
    'Same file as an earlier item of their album, not imported: delete their objects by hand',
    report.collisions,
  );
  if (report.unprocessed.length > 0) {
    console.log(`\nTo reprocess (${report.unprocessed.length}):`);
    for (const item of report.unprocessed) {
      console.log(`  ${item.id} ${item.album}/${item.fileName}: ${item.why}`);
    }
  }
  if (report.abandonedUploads > 0) {
    console.log(
      `\n${report.abandonedUploads} uploads were still going: they'll have to be sent again`,
    );
  }
  if (report.failedTasks.length > 0) {
    console.log(`\nTasks Convex gave up on (${report.failedTasks.length}):`);
    for (const task of report.failedTasks) {
      console.log(
        `  ${task.convexId}: ${JSON.stringify(task.task)} (${task.error ?? 'no error'})`,
      );
    }
  }
}

/** What doesn't match between Postgres and the export, by Convex ID. */
async function verify(
  db: Db,
  data: ConvexAlbumExport,
  plan: ImportPlan,
): Promise<string[]> {
  const problems: string[] = [];
  const expect = (what: string, actual: unknown, expected: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      problems.push(
        `${what}: Postgres has ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
      );
    }
  };

  const counts = await db.execute<{ table: string; n: number }>(sql`
    select 'albums' as table, count(*)::int as n from ${albumAlbums}
    union all select 'items', count(*)::int from ${albumItems}
    union all select 'derivatives', count(*)::int from ${albumDerivatives}
    union all select 'jobs', count(*)::int from ${albumItemJobs}
    union all select 'backups', count(*)::int from ${albumItemBackups}
    union all select 'pending deletes', count(*)::int from ${albumPendingDeletes}`);
  const countOf = (table: string) =>
    counts.find((row) => row.table === table)?.n ?? 0;
  expect('albums', countOf('albums'), data.albums.length);
  expect('items', countOf('items'), plan.items.length);
  expect('derivatives', countOf('derivatives'), plan.derivatives.length);
  expect('jobs', countOf('jobs'), plan.itemJobs.length);
  expect('backups', countOf('backups'), plan.itemBackups.length);
  expect(
    'pending deletes',
    countOf('pending deletes'),
    plan.pendingDeletes.length,
  );

  // Each album's listing: what the album page shows, against Convex's own count.
  const left = new Set(
    [...plan.report.duplicates, ...plan.report.collisions].map(
      (item) => item.convexId,
    ),
  );
  const leftOutReady = new Map<string, number>();
  for (const item of data.items) {
    if (left.has(item._id) && item.status === 'ready') {
      leftOutReady.set(item.albumId, (leftOutReady.get(item.albumId) ?? 0) + 1);
    }
  }
  const albums = await db.execute<{
    legacy_id: string;
    slug: string;
    title: string;
    ready: number;
    cover: string | null;
  }>(sql`
    select a.legacy_id, a.slug, a.title, c.legacy_id as cover,
      (select count(*)::int from ${albumItems} i where i.album_id = a.id and i.status = 'ready') as ready
    from ${albumAlbums} a left join ${albumItems} c on c.id = a.cover_item_id`);
  const albumRows = new Map(albums.map((row) => [row.legacy_id, row]));
  const convexReady = new Map<string, number>();
  for (const item of data.items) {
    if (item.status === 'ready') {
      convexReady.set(item.albumId, (convexReady.get(item.albumId) ?? 0) + 1);
    }
  }
  for (const album of data.albums) {
    const row = albumRows.get(album._id);
    expect(`album ${album.slug}`, row && { slug: row.slug, title: row.title }, {
      slug: album.slug,
      title: album.title,
    });
    expect(
      `album ${album.slug} listed items`,
      row?.ready,
      (convexReady.get(album._id) ?? 0) - (leftOutReady.get(album._id) ?? 0),
    );
  }

  // Every item, by its Convex ID.
  const items = await db.execute<{
    legacy_id: string;
    status: string;
    file_name: string;
    original_key: string;
    taken_at_ms: number;
    derivatives: string[] | null;
  }>(sql`
    select i.legacy_id, i.status::text as status, i.file_name, i.original_key,
      (extract(epoch from i.taken_at) * 1000)::float8 as taken_at_ms,
      array_agg(d.key order by d.key collate "C") filter (where d.key is not null) as derivatives
    from ${albumItems} i left join ${albumDerivatives} d on d.item_id = i.id
    group by i.id`);
  const itemRows = new Map(items.map((row) => [row.legacy_id, row]));
  let mismatched = 0;
  for (const item of data.items) {
    if (left.has(item._id)) continue;
    const row = itemRows.get(item._id);
    const actual = row && {
      status: row.status,
      fileName: row.file_name,
      originalKey: row.original_key,
      takenAt: Math.round(row.taken_at_ms),
      derivatives: row.derivatives ?? [],
    };
    const expected = {
      status: item.status,
      fileName: item.fileName,
      originalKey: item.original.key,
      takenAt: Math.round(item.takenAt),
      derivatives: Object.values(item.derivatives)
        .flatMap((derivative) => (derivative ? [derivative.key] : []))
        .sort(),
    };
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      if (mismatched++ < 10) {
        problems.push(
          `item ${item._id}: Postgres has ${JSON.stringify(actual)}, the export ${JSON.stringify(expected)}`,
        );
      }
    }
  }
  if (mismatched > 10) problems.push(`…and ${mismatched - 10} more items`);
  return problems;
}

main().catch((error: unknown) => {
  // Drizzle's own message is only the query; what Postgres said is its cause.
  console.error(error, error instanceof Error ? error.cause : undefined);
  process.exitCode = 1;
});
