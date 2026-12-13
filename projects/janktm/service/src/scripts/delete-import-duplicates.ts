/* eslint-disable no-console -- a command-line script */
/**
 * Deletes the objects of the items `import-convex` left out (Convex's duplicates, and copies of a
 * file their album already had), from its saved output:
 *
 *   nx import-convex janktm-service --args="<export dir> ..." | tee import.log
 *   nx delete-import-duplicates janktm-service --args="<import.log>"          (dry run)
 *   nx delete-import-duplicates janktm-service --args="<import.log> --yes"    (deletes)
 *
 * The log path is absolute, or relative to projects/janktm/service.
 *
 * Before deleting anything, it checks Postgres: it refuses if any of the objects is still an
 * item's original or motion, or a derivative, or is in a bucket the album doesn't use. Backup
 * copies listed with an item are left alone. Objects already gone are skipped, so it can be run
 * again.
 *
 * Uses UNIVERSE_DB_CONNECTION_STRING and S3_* (from .env.local), the same environment the import
 * ran with.
 */
import {
  DeleteObjectsCommand,
  HeadObjectCommand,
  NotFound,
  S3Client,
} from '@aws-sdk/client-s3';
import postgres from 'postgres';

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';

import { parseLeftOutObjects, type S3Object } from './import-left-out';

/** Most keys S3 deletes in one request. */
const DELETE_BATCH = 1000;
const HEAD_CONCURRENCY = 16;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { yes: { type: 'boolean', default: false } },
});

async function main() {
  const [logFile] = positionals;
  if (!logFile) {
    throw new Error(
      'Pass import-convex\'s saved output: nx delete-import-duplicates janktm-service --args="<log>"',
    );
  }

  // `nx delete-import-duplicates` runs from the project directory, where `nx setup environment`
  // writes it.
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

  const leftOut = parseLeftOutObjects(readFileSync(resolve(logFile), 'utf8'));
  const objects = dedupe(leftOut.objects);
  if (leftOut.items === 0) {
    console.log('The output lists no left-out items: nothing to delete.');
    return;
  }
  const target = new URL(env('UNIVERSE_DB_CONNECTION_STRING'));
  console.log(`Database: ${target.hostname}${target.pathname}`);
  console.log(
    `${leftOut.items} items left out, with ${objects.length} objects${
      leftOut.backups.length > 0
        ? ` (and ${leftOut.backups.length} backup copies, left alone)`
        : ''
    }`,
  );
  for (const [bucket, keys] of byBucket(objects)) {
    console.log(`  ${bucket}: ${keys.length}`);
  }

  const sql = postgres(env('UNIVERSE_DB_CONNECTION_STRING'), { max: 1 });
  try {
    await refuseIfInUse(sql, objects);
  } finally {
    await sql.end();
  }
  console.log("None of them is an imported item's or derivative's.");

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
    const present = await existing(s3, objects);
    const gone = objects.length - present.length;
    console.log(
      `${present.length} still in S3${gone > 0 ? `, ${gone} already gone` : ''}`,
    );
    if (present.length === 0) return;
    if (!values.yes) {
      console.log(`\nDry run: pass --yes to delete the ${present.length}.`);
      return;
    }

    let deleted = 0;
    const errors: string[] = [];
    for (const [bucket, keys] of byBucket(present)) {
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const response = await s3.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: keys.slice(i, i + DELETE_BATCH).map((Key) => ({ Key })),
              Quiet: false,
            },
          }),
        );
        deleted += response.Deleted?.length ?? 0;
        for (const error of response.Errors ?? []) {
          errors.push(`${bucket}/${error.Key}: ${error.Code} ${error.Message}`);
        }
      }
    }
    console.log(`\nDeleted ${deleted} objects.`);
    if (errors.length > 0) {
      console.error(`${errors.length} failed:`);
      for (const error of errors) console.error(`  ${error}`);
      process.exitCode = 1;
    }
  } finally {
    s3.destroy();
  }
}

/**
 * Throws if an object is in a bucket the album doesn't use, or is still an item's original or
 * motion, or a derivative: the output it came from is wrong, or the import kept it after all.
 */
async function refuseIfInUse(
  sql: postgres.Sql,
  objects: S3Object[],
): Promise<void> {
  const buckets = new Set(
    (
      await sql<{ bucket: string }[]>`
        select original_bucket as bucket from janktm_album.items
        union select motion_bucket from janktm_album.items where motion_bucket is not null
        union select bucket from janktm_album.derivatives`
    ).map((row) => row.bucket),
  );
  const strange = objects.filter((object) => !buckets.has(object.bucket));
  if (strange.length > 0) {
    throw new Error(
      `Not buckets the album uses: ${[...new Set(strange.map((o) => o.bucket))].join(', ')}`,
    );
  }

  const bucketList = objects.map((object) => object.bucket);
  const keyList = objects.map((object) => object.key);
  const inUse = await sql<{ object: string; owner: string }[]>`
    with listed as (
      select * from unnest(${bucketList}::text[], ${keyList}::text[]) as o(bucket, key)
    )
    select l.bucket || '/' || l.key as object, 'item ' || i.id as owner
      from listed l
      join janktm_album.items i
        on (i.original_bucket = l.bucket and i.original_key = l.key)
        or (i.motion_bucket = l.bucket and i.motion_key = l.key)
    union all
    select l.bucket || '/' || l.key, 'derivative of item ' || d.item_id
      from listed l
      join janktm_album.derivatives d on d.bucket = l.bucket and d.key = l.key`;
  if (inUse.length > 0) {
    throw new Error(
      `${inUse.length === 1 ? '1 of the objects is' : `${inUse.length} of the objects are`} in use, so nothing was deleted:\n${inUse
        .map(({ object, owner }) => `  ${object} (${owner})`)
        .join('\n')}`,
    );
  }
}

/** The objects S3 still has. */
async function existing(
  s3: S3Client,
  objects: S3Object[],
): Promise<S3Object[]> {
  const found: S3Object[] = [];
  let next = 0;
  const worker = async () => {
    while (next < objects.length) {
      const object = objects[next++];
      if (!object) return;
      try {
        await s3.send(
          new HeadObjectCommand({ Bucket: object.bucket, Key: object.key }),
        );
        found.push(object);
      } catch (error) {
        if (!(error instanceof NotFound)) throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: HEAD_CONCURRENCY }, worker));
  return found;
}

function byBucket(objects: S3Object[]): Map<string, string[]> {
  const buckets = new Map<string, string[]>();
  for (const { bucket, key } of objects) {
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), key]);
  }
  return buckets;
}

function dedupe(objects: S3Object[]): S3Object[] {
  const seen = new Map<string, S3Object>();
  for (const object of objects)
    seen.set(`${object.bucket}/${object.key}`, object);
  return [...seen.values()];
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
