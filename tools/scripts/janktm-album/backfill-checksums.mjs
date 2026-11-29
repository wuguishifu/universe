#!/usr/bin/env node
// Backfills album items' CRC64NVME checksums, so new uploads of files already in an album are
// found to be duplicates. Uploads have had one since they were checksummed; this is for the items
// from before that:
// - an uploaded item whose backup is done: its backup's checksum, already in Convex.
// - anything else (the imported albums): a HEAD of its copy in the backup store, which has the
//   CRC64NVME that S3 computed for it (Glacier objects don't need restoring for a HEAD).
//
// Usage: node tools/scripts/janktm-album/backfill-checksums.mjs --bucket <backup bucket> [options]
//   --bucket <name>        the backup store's bucket the copies are in
//   --key-prefix <p>       put before an item's key to get its copy's key (default none)
//   --limit <n>            only look at the first n items without a checksum (oldest first)
//   --concurrency <n>      HEADs at once (default 16)
//   --report <file>        write every item that couldn't be filled in, and why, as JSON
//   --dry-run              look everything up, but save nothing
//
// A copy's key is the item's key (with --key-prefix in front). If that's not there, the other
// Unicode normalization of it is tried too (macOS lists names decomposed, uploads were NFC).
// A checksum is only saved when the copy is the size of the item's original, and only for an item
// that has none yet, so it's safe to stop and rerun: a rerun picks up where it left off.
//
// CONVEX_URL, JANKTM_CONVEX_SECRET and the backup store's BACKUP_S3_* come from this folder's
// .env.local (nx setup environment), but the shell's win: set them there for production.
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { config } from 'dotenv';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

config({ path: path.join(import.meta.dirname, '.env.local'), quiet: true });

const USAGE =
  'usage: backfill-checksums.mjs --bucket B [--key-prefix P] [--limit N] [--concurrency N] [--report FILE] [--dry-run]';

/** Items asked for per page (and saved per `setChecksums`). */
const PAGE_SIZE = 200;
/** Examples of each problem printed at the end. */
const EXAMPLES = 5;

let values;
try {
  ({ values } = parseArgs({
    options: {
      bucket: { type: 'string' },
      'key-prefix': { type: 'string', default: '' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '16' },
      report: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  }));
} catch (error) {
  fail(`${error.message}\n${USAGE}`);
}
if (!values.bucket) fail(`--bucket is required\n${USAGE}`);
const bucket = values.bucket;
const keyPrefix = values['key-prefix'];
const limit = values.limit ? positiveInt('--limit', values.limit) : Infinity;
const concurrency = positiveInt('--concurrency', values.concurrency);
const dryRun = values['dry-run'];

const convexUrl = required('CONVEX_URL');
const secret = required('JANKTM_CONVEX_SECRET');
const convex = new ConvexHttpClient(convexUrl);
const store = new S3Client({
  // Unset for AWS; set to try this against another store, e.g. local Garage.
  endpoint: process.env.BACKUP_S3_ENDPOINT || undefined,
  region: required('BACKUP_S3_REGION'),
  forcePathStyle: process.env.BACKUP_S3_FORCE_PATH_STYLE === 'true',
  credentials: {
    accessKeyId: required('BACKUP_S3_ACCESS_KEY_ID'),
    secretAccessKey: required('BACKUP_S3_SECRET_ACCESS_KEY'),
  },
});

console.log(
  `${dryRun ? '[dry run] ' : ''}Backfilling checksums on ${convexUrl} from s3://${bucket}/${keyPrefix}…`,
);

const counts = {
  looked: 0,
  fromBackup: 0,
  fromStore: 0,
  saved: 0,
};
/** Items that couldn't be filled in, by reason. */
const problems = new Map();
/** Checksums found, by album, then by checksum and size: what's already a duplicate. */
const byContent = new Map();

let cursor = null;
let isDone = false;
/** Whether --limit stopped it before the last item. */
let limited = false;
while (!isDone && counts.looked < limit) {
  const page = await convex.query(anyApi.album.checksums.withoutChecksum, {
    secret,
    paginationOpts: { numItems: PAGE_SIZE, cursor },
  });
  cursor = page.continueCursor;
  isDone = page.isDone;
  const items = page.items.slice(0, limit - counts.looked);
  if (
    items.length < page.items.length ||
    (!isDone && counts.looked + items.length >= limit)
  ) {
    limited = true;
  }
  if (items.length === 0) continue;
  counts.looked += items.length;

  const found = await mapConcurrent(items, concurrency, checksumOf);
  const checksums = [];
  for (const [i, result] of found.entries()) {
    const item = items[i];
    if ('problem' in result) {
      addProblem(result.problem, item, result.detail);
      continue;
    }
    if (result.from === 'backup') counts.fromBackup++;
    else counts.fromStore++;
    checksums.push({
      itemId: item.itemId,
      checksumCrc64nvme: result.checksum,
      sizeBytes: item.original.sizeBytes,
    });
    noteContent(item, result.checksum);
  }

  if (!dryRun && checksums.length > 0) {
    const { saved, skipped } = await convex.mutation(
      anyApi.album.checksums.setChecksums,
      { secret, checksums },
    );
    counts.saved += saved;
    const byId = new Map(items.map((item) => [item.itemId, item]));
    for (const { itemId, reason } of skipped) {
      // An item that got a checksum meanwhile (say, a second run at once) is fine.
      if (reason !== 'has_checksum')
        addProblem(`convex: ${reason}`, byId.get(itemId));
    }
  }
  console.log(
    `${counts.looked} looked at: ${counts.fromBackup + counts.fromStore} found, ${problemCount()} not`,
  );
}

// MARK: summary

console.log('');
console.log(
  `Looked at ${plural(counts.looked, 'item')} without a checksum${limited ? ' (stopped at --limit)' : ' (all of them)'}.`,
);
console.log(`  from their recorded backups: ${counts.fromBackup}`);
console.log(`  from s3://${bucket}: ${counts.fromStore}`);
console.log(dryRun ? '  saved: none (dry run)' : `  saved: ${counts.saved}`);
for (const [reason, items] of problems) {
  console.log(`  ${reason}: ${items.length}`);
  for (const item of items.slice(0, EXAMPLES)) {
    console.log(`    ${item.key}${item.detail ? ` (${item.detail})` : ''}`);
  }
}

const groups = [...byContent.values()].flatMap((album) =>
  [...album.values()].filter((keys) => keys.length > 1),
);
if (groups.length > 0) {
  const extra = groups.reduce((n, keys) => n + keys.length - 1, 0);
  console.log('');
  console.log(
    `Among these, ${plural(groups.length, 'file')} ${groups.length === 1 ? 'is' : 'are'} in an album more than once (${plural(extra, 'extra copy', 'extra copies')}). They're left as they are; for example:`,
  );
  for (const keys of groups.slice(0, EXAMPLES)) {
    console.log(`  ${keys.join('  =  ')}`);
  }
}

if (values.report) {
  const report = {
    convexUrl,
    bucket,
    keyPrefix,
    dryRun,
    counts,
    problems: Object.fromEntries(problems),
    duplicates: groups,
  };
  await writeFile(values.report, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nWrote ${values.report}`);
}

// MARK: lookups

/**
 * An item's checksum: its backup's, or its copy's in the store. Resolves with `{ checksum, from }`
 * or `{ problem, detail? }`.
 */
async function checksumOf(item) {
  if (item.backupChecksumCrc64nvme) {
    return { checksum: item.backupChecksumCrc64nvme, from: 'backup' };
  }
  const keys = keyVariants(`${keyPrefix}${item.original.key}`);
  for (const key of keys) {
    let head;
    try {
      head = await store.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
          ChecksumMode: 'ENABLED',
        }),
      );
    } catch (error) {
      const status = error?.$metadata?.httpStatusCode;
      if (status === 404) continue;
      if (status === 403) {
        // Without s3:ListBucket, S3 answers a missing key with 403 too.
        return { problem: 'forbidden (or missing, without s3:ListBucket)' };
      }
      return { problem: 'error', detail: `${error.name}: ${error.message}` };
    }
    const detail =
      key === item.original.key ? undefined : `as ${JSON.stringify(key)}`;
    if (head.ContentLength !== item.original.sizeBytes) {
      return {
        problem: 'size mismatch',
        detail: `${head.ContentLength} bytes in the store, ${item.original.sizeBytes} in the album${detail ? `, ${detail}` : ''}`,
      };
    }
    if (!head.ChecksumCRC64NVME) {
      return { problem: 'no CRC64NVME on the copy', detail };
    }
    return { checksum: head.ChecksumCRC64NVME, from: 'store' };
  }
  return { problem: 'not in the store' };
}

/** The key, then its other Unicode normalizations, if they're different. */
function keyVariants(key) {
  return [...new Set([key, key.normalize('NFC'), key.normalize('NFD')])];
}

function addProblem(reason, item, detail) {
  const list = problems.get(reason) ?? [];
  list.push({
    itemId: item?.itemId,
    key: item ? `${item.original.bucket}/${item.original.key}` : '(unknown)',
    ...(detail ? { detail } : {}),
  });
  problems.set(reason, list);
}

function problemCount() {
  let n = 0;
  for (const list of problems.values()) n += list.length;
  return n;
}

function noteContent(item, checksum) {
  const album = byContent.get(item.albumId) ?? new Map();
  const content = `${checksum}/${item.original.sizeBytes}`;
  const keys = album.get(content) ?? [];
  keys.push(item.original.key);
  album.set(content, keys);
  byContent.set(item.albumId, album);
}

// MARK: helpers

/** `fn` over `items`, `limit` at a time, in order. */
async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function required(name) {
  const value = process.env[name];
  if (!value)
    fail(
      `${name} is not set (in the shell or ${path.join(import.meta.dirname, '.env.local')})`,
    );
  return value;
}

function positiveInt(flag, value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0)
    fail(`${flag} must be a positive integer`);
  return n;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
