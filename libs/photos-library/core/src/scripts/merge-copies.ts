/* eslint-disable no-console -- a command-line script */
/**
 * Merges each uploader's copies of a file (items with the same checksum and size) into one item
 * that's in all of their albums. From a service's project:
 *
 *   nx merge-copies <service>                  (dry run: the first few merges, and the totals)
 *   nx merge-copies <service> --args="--all"   (dry run: every merge)
 *   nx merge-copies <service> --args="--yes"   (merges)
 *
 * `planMerge` picks the item to keep. Merging a file, in one transaction: the keeper is added to the
 * copies' albums, as of when they were; it becomes the cover of any album one of them was the cover
 * of; uploads that became one of them point to it; and it takes a copy's capture time if that has a
 * better source. The copies go, and their files go to `pending_deletes`, which the service's upkeep
 * deletes once they've been there for half an hour. Their backups and those records stay.
 *
 * Links to a copy stop working. Where items have a `legacy_id`, the keeper takes a copy's if it has
 * none of its own.
 *
 * Before any of that, it checks that S3 has the keeper's files. It leaves alone files it can't merge
 * safely, and says why, and items without an uploader, which uploads never match either. It takes the
 * locks the stores take, so it can run while the service does, and can be run again.
 *
 * Uses UNIVERSE_DB_CONNECTION_STRING and S3_* (from .env.local).
 */
import { HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import postgres from 'postgres';

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';

import { filesToDelete } from '../lib/deletes/pending-deletes';
import { fileLockKey } from '../lib/store/file-lock';

import { type Copy, planMerge } from './merge-plan';

const HEAD_CONCURRENCY = 16;
/** Merges a dry run lists without `--all`. */
const LISTED = 20;

const { values } = parseArgs({
  options: {
    schema: { type: 'string' },
    yes: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
  },
});

type Item = Copy & {
  uploadedBy: string;
  checksum: string;
  sizeBytes: number;
  fileName: string;
  originalBucket: string;
  originalKey: string;
  motionBucket: string | null;
  motionKey: string | null;
  legacyId: string | null;
  albums: string[];
};

type Merge = { keeper: Item; copies: Item[]; takenAtFrom: Item | null };
type Left = { items: Item[]; why: string };

type Library = {
  sql: postgres.Sql;
  schema: string;
  /** Whether its items have a `legacy_id`. */
  hasLegacyId: boolean;
};

async function main() {
  const { schema } = values;
  if (!schema) throw new Error("Pass --schema, the library's Postgres schema");

  // `nx merge-copies` runs from the service's directory, where `nx setup environment` writes it.
  const envFile = resolve('.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) {
      throw new Error(
        `${name} is not set. Run \`nx setup environment\` first.`,
      );
    }
    return value;
  };

  const target = new URL(env('UNIVERSE_DB_CONNECTION_STRING'));
  console.log(`Database: ${target.hostname}${target.pathname}, ${schema}`);
  const sql = postgres(env('UNIVERSE_DB_CONNECTION_STRING'), { max: 1 });
  const s3 = new S3Client({
    endpoint: env('S3_ENDPOINT'),
    region: env('S3_REGION'),
    credentials: {
      accessKeyId: env('S3_ACCESS_KEY_ID'),
      secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
    },
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  });

  try {
    const [legacy] = await sql`
      select 1 from information_schema.columns
      where table_schema = ${schema} and table_name = 'items' and column_name = 'legacy_id'`;
    const library: Library = { sql, schema, hasLegacyId: legacy !== undefined };

    const { merges, left } = await plan(library, s3);
    await report(library, merges, left);
    if (merges.length === 0) return;
    if (!values.yes) {
      console.log(
        `\nDry run: pass --yes to merge ${merges.length === 1 ? 'it' : `the ${merges.length}`}.`,
      );
      return;
    }

    let merged = 0;
    for (const planned of merges) {
      if (await merge(library, planned)) merged++;
      if (merged > 0 && merged % 200 === 0) {
        console.log(`  merged ${merged}/${merges.length}`);
      }
    }
    console.log(`\nMerged ${plural(merged, 'file')}.`);
    const skipped = merges.length - merged;
    if (skipped > 0) {
      console.log(`${skipped} changed meanwhile: run again for those.`);
    }
  } finally {
    s3.destroy();
    await sql.end();
  }
}

/** What to merge, and what to leave alone. */
async function plan(
  library: Library,
  s3: S3Client,
): Promise<{ merges: Merge[]; left: Left[] }> {
  const { sql, schema } = library;
  const items = sql(`${schema}.items`);
  const copied = await readItems(
    library,
    sql,
    sql`(i.uploaded_by, i.checksum_crc64nvme, i.original_size_bytes) in (
      select uploaded_by, checksum_crc64nvme, original_size_bytes from ${items}
      where uploaded_by is not null
      group by 1, 2, 3 having count(*) > 1
    )`,
  );
  const files = new Map<string, Item[]>();
  for (const item of copied) {
    const file = JSON.stringify([
      item.uploadedBy,
      item.checksum,
      item.sizeBytes,
    ]);
    files.set(file, [...(files.get(file) ?? []), item]);
  }

  const sharing = await itemsSharingObjects(library);
  const merges: Merge[] = [];
  const left: Left[] = [];
  for (const same of files.values()) {
    const planned = planMerge(same);
    if ('leave' in planned) {
      left.push({ items: same, why: planned.leave });
    } else if (same.some((item) => sharing.has(item.id))) {
      // Deleting one's files would delete the other's.
      left.push({ items: same, why: 'one shares an S3 object with another' });
    } else {
      merges.push(planned);
    }
  }

  const missing = await withoutFiles(
    s3,
    merges.map(({ keeper }) => keeper),
  );
  return {
    merges: merges.filter(({ keeper }) => !missing.has(keeper.id)),
    left: [
      ...left,
      ...merges
        .filter(({ keeper }) => missing.has(keeper.id))
        .map(({ keeper, copies }) => ({
          items: [keeper, ...copies],
          why: `S3 doesn't have the files of the one to keep (${keeper.id})`,
        })),
    ],
  };
}

async function readItems(
  { schema, hasLegacyId }: Library,
  sql: postgres.Sql | postgres.TransactionSql,
  where: postgres.PendingQuery<postgres.Row[]>,
): Promise<Item[]> {
  const rows = await sql<Item[]>`
    select i.id, i.status::text as status, i.file_name as "fileName",
      i.uploaded_by as "uploadedBy", i.checksum_crc64nvme as checksum,
      i.original_size_bytes::float8 as "sizeBytes",
      i.original_bucket as "originalBucket", i.original_key as "originalKey",
      i.motion_bucket as "motionBucket", i.motion_key as "motionKey",
      i.motion_size_bytes::float8 as "motionSizeBytes",
      i.taken_at_source::text as "takenAtSource",
      ${hasLegacyId ? sql`i.legacy_id` : sql`null`} as "legacyId",
      array(
        select a.title
        from ${sql(`${schema}.album_items`)} ai
        join ${sql(`${schema}.albums`)} a on a.id = ai.album_id
        where ai.item_id = i.id
        order by a.title
      ) as albums
    from ${sql(`${schema}.items`)} i
    where ${where}
    order by i.file_name, i.id`;
  return [...rows];
}

/** Items with an original, motion or derivative at the same place as another's. */
async function itemsSharingObjects({
  sql,
  schema,
}: Library): Promise<Set<string>> {
  const items = sql(`${schema}.items`);
  const rows = await sql<{ ids: string[] }[]>`
    select array_agg(distinct item_id::text) as ids
    from (
      select id as item_id, original_bucket as bucket, original_key as key from ${items}
      union all
      select id, motion_bucket, motion_key from ${items} where motion_key is not null
      union all
      select item_id, bucket, key from ${sql(`${schema}.derivatives`)}
    ) objects
    group by bucket, key
    having count(distinct item_id) > 1`;
  return new Set(rows.flatMap((row) => row.ids));
}

/** Those of these items whose original or motion S3 doesn't have, or has at another size. */
async function withoutFiles(s3: S3Client, items: Item[]): Promise<Set<string>> {
  const has = async (bucket: string, key: string, size: number) => {
    try {
      const head = await s3.send(
        new HeadObjectCommand({ Bucket: bucket, Key: key }),
      );
      return head.ContentLength === size;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  };
  const missing = new Set<string>();
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      if (!item) return;
      const { motionBucket, motionKey, motionSizeBytes } = item;
      const ok =
        (await has(item.originalBucket, item.originalKey, item.sizeBytes)) &&
        (!motionBucket ||
          !motionKey ||
          motionSizeBytes === null ||
          (await has(motionBucket, motionKey, motionSizeBytes)));
      if (!ok) missing.add(item.id);
    }
  };
  await Promise.all(Array.from({ length: HEAD_CONCURRENCY }, worker));
  return missing;
}

async function report(
  { sql, schema }: Library,
  merges: Merge[],
  left: Left[],
): Promise<void> {
  const copies = merges.flatMap((m) => m.copies);
  const bytes = copies.reduce(
    (sum, { sizeBytes, motionSizeBytes }) =>
      sum + sizeBytes + (motionSizeBytes ?? 0),
    0,
  );
  console.log(
    `${plural(merges.length, 'file')} to merge: ${plural(copies.length, 'copy', 'copies')} to delete, ${(bytes / 1e9).toFixed(2)} GB of originals`,
  );
  const listed = values.all ? merges : merges.slice(0, LISTED);
  for (const { keeper, copies: going } of listed) {
    console.log(
      `  ${keeper.fileName}: ${inAlbums(keeper)} + ${going.map(inAlbums).join(' + ')}`,
    );
  }
  if (listed.length < merges.length) {
    console.log(
      `  … and ${merges.length - listed.length} more (--all lists them)`,
    );
  }
  const retimed = merges.filter((m) => m.takenAtFrom !== null).length;
  if (retimed > 0) {
    console.log(`${retimed} get a better capture time from a copy`);
  }
  // One of them fits the keeper, if it has none.
  const lostLinks = merges.reduce((sum, { keeper, copies: going }) => {
    const ids = [keeper, ...going].filter((item) => item.legacyId !== null);
    return sum + Math.max(0, ids.length - 1);
  }, 0);
  if (lostLinks > 0) {
    console.log(
      `${plural(lostLinks, 'legacy ID')} can't be kept, so links by ${lostLinks === 1 ? 'it' : 'them'} stop working`,
    );
  }
  if (left.length > 0) {
    console.log(`${plural(left.length, 'file')} left alone:`);
    for (const { items, why } of left) {
      console.log(
        `  ${items[0]?.fileName}: ${items.map(inAlbums).join(' + ')} (${why})`,
      );
    }
  }
  const [unowned] = await sql<{ files: number }[]>`
    select count(*)::int as files from (
      select 1 from ${sql(`${schema}.items`)} where uploaded_by is null
      group by checksum_crc64nvme, original_size_bytes having count(*) > 1
    ) copied`;
  if (unowned && unowned.files > 0) {
    console.log(
      `${plural(unowned.files, 'file')} with copies that have no uploader, left alone`,
    );
  }
}

/**
 * Merges one file's items. False, with nothing changed, if they aren't as planned any more.
 */
async function merge(
  library: Library,
  { keeper, copies }: Merge,
): Promise<boolean> {
  const { sql, schema, hasLegacyId } = library;
  const items = sql(`${schema}.items`);
  const albumItems = sql(`${schema}.album_items`);
  const albums = sql(`${schema}.albums`);
  const uploads = sql(`${schema}.uploads`);
  const pendingDeletes = sql(`${schema}.pending_deletes`);
  const copyIds = copies.map((copy) => copy.id);
  return await sql.begin(async (tx) => {
    // As the stores do: the file, then items by ID, then albums by ID.
    const lock = fileLockKey(schema, {
      checksumCrc64nvme: keeper.checksum,
      sizeBytes: keeper.sizeBytes,
    });
    await tx`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
    const isFile = tx`uploaded_by = ${keeper.uploadedBy}
      and checksum_crc64nvme = ${keeper.checksum}
      and original_size_bytes = ${keeper.sizeBytes}`;
    await tx`select 1 from ${items} where ${isFile} order by id for update`;
    const now = planMerge(await readItems(library, tx, isFile));
    if ('leave' in now || !sameMerge(now, { keeper, copies })) return false;

    await tx`
      select 1 from ${albums}
      where id in (
          select album_id from ${albumItems} where item_id in ${tx([keeper.id, ...copyIds])}
        )
        or cover_item_id in ${tx(copyIds)}
      order by id for no key update`;
    await tx`
      insert into ${albumItems} (album_id, item_id, added_at)
      select album_id, ${keeper.id}::uuid, min(added_at) from ${albumItems}
      where item_id in ${tx(copyIds)}
      group by album_id
      on conflict (album_id, item_id) do update
        set added_at = least(${albumItems}.added_at, excluded.added_at)`;
    await tx`
      update ${albums} set cover_item_id = ${keeper.id} where cover_item_id in ${tx(copyIds)}`;
    await tx`
      update ${uploads} set item_id = ${keeper.id} where item_id in ${tx(copyIds)}`;
    await tx`
      update ${uploads} set duplicate_of_item_id = ${keeper.id}
      where duplicate_of_item_id in ${tx(copyIds)}`;
    if (now.takenAtFrom) {
      await tx`
        update ${items} k set taken_at = c.taken_at, taken_at_source = c.taken_at_source
        from ${items} c
        where k.id = ${keeper.id} and c.id = ${now.takenAtFrom.id}`;
    }

    const derivatives = await tx<
      { itemId: string; bucket: string; key: string }[]
    >`
      select item_id as "itemId", bucket, key from ${sql(`${schema}.derivatives`)}
      where item_id in ${tx(copyIds)}`;
    // Locked, so a backup finishing now is either seen as over, or finds the original kept for it.
    const queued = await tx<{ itemId: string }[]>`
      select item_id as "itemId" from ${sql(`${schema}.item_backups`)}
      where item_id in ${tx(copyIds)} and status = 'queued'
      for update`;
    const files = now.copies.flatMap((copy) =>
      filesToDelete({
        id: copy.id,
        original: { bucket: copy.originalBucket, key: copy.originalKey },
        motion:
          copy.motionBucket && copy.motionKey
            ? { bucket: copy.motionBucket, key: copy.motionKey }
            : null,
        derivatives: derivatives.filter((d) => d.itemId === copy.id),
        backupQueued: queued.some((row) => row.itemId === copy.id),
      }),
    );
    await tx`
      insert into ${pendingDeletes} ${tx(
        files.map(({ bucket, key, backupItemId }) => ({
          bucket,
          key,
          backup_item_id: backupItemId,
        })),
      )}
      on conflict do nothing`;
    await tx`delete from ${items} where id in ${tx(copyIds)}`;

    const legacyId = now.copies.find((copy) => copy.legacyId)?.legacyId;
    if (hasLegacyId && legacyId && !now.keeper.legacyId) {
      // Once the copy is gone: it's unique.
      await tx`
        update ${items} set legacy_id = ${legacyId} where id = ${keeper.id}`;
    }
    return true;
  });
}

/** Whether it's the same items, keeping the same one with the same files. */
function sameMerge(
  now: { keeper: Item; copies: Item[] },
  planned: { keeper: Item; copies: Item[] },
): boolean {
  const ids = (copies: Item[]) =>
    copies
      .map((copy) => copy.id)
      .sort()
      .join();
  return (
    now.keeper.id === planned.keeper.id &&
    now.keeper.originalKey === planned.keeper.originalKey &&
    now.keeper.motionKey === planned.keeper.motionKey &&
    ids(now.copies) === ids(planned.copies)
  );
}

function inAlbums({ albums }: Item): string {
  return albums.length === 0
    ? '(no album)'
    : albums.map((title) => `"${title}"`).join(', ');
}

function plural(n: number, noun: string, nouns = `${noun}s`): string {
  return `${n} ${n === 1 ? noun : nouns}`;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
