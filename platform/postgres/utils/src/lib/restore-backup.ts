/**
 * Restores a backup that postgres-backups-service wrote to the backup bucket.
 *
 *   nx db:restore-backup postgres-utils                     # the newest backup, into the local database
 *   nx db:restore-backup postgres-utils --args="--list"
 *   nx db:restore-backup postgres-utils --args="--prefix daily/ --migrate"
 *   nx db:restore-backup postgres-utils --args="--key daily/universe-2026-12-08T03-30-00Z.dump --yes"
 *
 * - `--list`: list the backups and stop.
 * - `--key <key>`: restore this dump. Otherwise the newest backup, or the newest under `--prefix`.
 * - `--migrate`: run this branch's migrations afterwards, as `db:seed` does.
 * - `--yes`: skip the confirmation prompt.
 *
 * The target is `RESTORE_TARGET_DB_CONNECTION_STRING` if set: a database on any server, which must
 * hold no tables (e.g. a new server, after losing the old one). Otherwise it's
 * `UNIVERSE_DB_CONNECTION_STRING` from `.env.local`, which must be on localhost and is dropped and
 * created again first. The bucket is read with `BACKUP_S3_*`, as postgres-backups-service writes it.
 *
 * A backup holds every table's schema but only the allowlisted tables' rows, so the rest come back
 * empty. pg_restore runs in Docker, in the `postgres` image for the newer of the target's and the
 * dump's major versions.
 */
import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import chalk from 'chalk';
import z from 'zod';

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { loadEnvFile, stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';

import {
  type BackupManifest,
  backupManifestSchema,
  DUMP_EXTENSION,
  manifestKeyFor,
} from '@platform/postgres-backups-contracts/manifest';

import {
  describe,
  fail,
  isLocal,
  pgRun,
  psqlValue,
  quoteIdentifier,
  removeOnExit,
  serverMajor,
  step,
  withDatabase,
} from './pg-docker';

const projectDir = resolve(import.meta.dirname, '..', '..');
const repoRoot = resolve(projectDir, '..', '..', '..');
// Under the gitignored tmp/, and removed when the restore ends: it holds production data.
const workDir = join(repoRoot, 'tmp', 'postgres-restore');

// MARK: arguments and environment

const { values: args } = parseArgs({
  options: {
    list: { type: 'boolean', default: false },
    key: { type: 'string' },
    prefix: { type: 'string' },
    migrate: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});
if (args.key && args.prefix) fail('pass --key or --prefix, not both');

const envFile = join(projectDir, '.env.local');
if (existsSync(envFile)) loadEnvFile(envFile);

const bucketEnvSchema = z.object({
  BACKUP_S3_ENDPOINT: z.url(),
  // Blank (as in .env.example) counts as unset.
  BACKUP_S3_REGION: z
    .string()
    .optional()
    .transform((value) => value || 'auto'),
  BACKUP_S3_ACCESS_KEY_ID: z.string().min(1),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().min(1),
  BACKUP_S3_BUCKET: z.string().min(1),
  BACKUP_S3_FORCE_PATH_STYLE: z.stringbool().default(false),
});
const bucketEnv = bucketEnvSchema.safeParse(process.env);
const env = bucketEnv.success
  ? bucketEnv.data
  : fail(
      `set the backup bucket's BACKUP_S3_* variables (in .env.local, or run \`nx setup environment\`):\n${z.prettifyError(bucketEnv.error)}`,
    );
const bucket = env.BACKUP_S3_BUCKET;
const s3 = new S3Client({
  endpoint: env.BACKUP_S3_ENDPOINT,
  region: env.BACKUP_S3_REGION,
  credentials: {
    accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID,
    secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY,
  },
  forcePathStyle: env.BACKUP_S3_FORCE_PATH_STYLE,
  // As postgres-backups-service: not every S3-compatible store takes every default checksum.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

// MARK: backups

type Listed = { key: string; sizeBytes: number; lastModified: Date };

const listBackups = async (): Promise<Listed[]> => {
  const objects: Listed[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: args.prefix,
        ContinuationToken: token,
      }),
    );
    for (const object of page.Contents ?? []) {
      if (!object.Key) continue;
      objects.push({
        key: object.Key,
        sizeBytes: object.Size ?? 0,
        lastModified: object.LastModified ?? new Date(0),
      });
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);

  // A dump is complete once its manifest is written beside it.
  const keys = new Set(objects.map(({ key }) => key));
  return objects
    .filter(
      ({ key }) =>
        key.endsWith(DUMP_EXTENSION) && keys.has(manifestKeyFor(key)),
    )
    .sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
};

const readManifest = async (dumpKey: string): Promise<BackupManifest> => {
  const object = await s3.send(
    new GetObjectCommand({ Bucket: bucket, Key: manifestKeyFor(dumpKey) }),
  );
  const parsed = backupManifestSchema.safeParse(
    JSON.parse((await object.Body?.transformToString('utf8')) ?? 'null'),
  );
  return parsed.success
    ? parsed.data
    : fail(
        `${manifestKeyFor(dumpKey)} isn't a backup manifest:\n${z.prettifyError(parsed.error)}`,
      );
};

const formatBytes = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(2)} GB`
    : `${(bytes / 1e6).toFixed(1)} MB`;

/** Downloads `key` to `path`, and fails unless it's the SHA-256 the manifest recorded. */
const download = async (key: string, path: string, sha256: string) => {
  const object = await s3.send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
  );
  const body =
    object.Body instanceof Readable
      ? object.Body
      : fail(`couldn't read ${key}`);
  const hash = createHash('sha256');
  await pipeline(
    body,
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        callback(null, chunk);
      },
    }),
    createWriteStream(path),
  );
  const actual = hash.digest('hex');
  if (actual !== sha256) {
    fail(
      `${key} has SHA-256 ${actual}, but its manifest says ${sha256}; it's corrupt or was replaced`,
    );
  }
};

const backups = await listBackups();
if (args.list) {
  if (backups.length === 0) console.log(`No backups in ${bucket}.`);
  for (const backup of backups) {
    console.log(
      `${backup.lastModified.toISOString()}  ${formatBytes(backup.sizeBytes).padStart(9)}  ${backup.key}`,
    );
  }
  process.exit(0);
}

const chosen = args.key
  ? (backups.find(({ key }) => key === args.key) ??
    fail(`${args.key} isn't a complete backup in ${bucket} (see --list)`))
  : (backups[0] ??
    fail(
      `no backups in ${bucket}${args.prefix ? ` under ${args.prefix}` : ''}`,
    ));
const manifest = await readManifest(chosen.key);

// MARK: target

// An empty line in .env.local counts as unset.
const explicitTarget =
  process.env.RESTORE_TARGET_DB_CONNECTION_STRING || undefined;
const targetUrl =
  explicitTarget ??
  process.env.UNIVERSE_DB_CONNECTION_STRING ??
  fail(
    'set RESTORE_TARGET_DB_CONNECTION_STRING, or UNIVERSE_DB_CONNECTION_STRING in .env.local (`nx setup environment`)',
  );
const recreate = !explicitTarget;
if (recreate) {
  if (process.env.ENVIRONMENT === 'production') {
    fail(
      'ENVIRONMENT is production; set RESTORE_TARGET_DB_CONNECTION_STRING to restore anywhere but a local database',
    );
  }
  if (!isLocal(targetUrl)) {
    fail(
      `refusing to drop ${new URL(targetUrl).hostname}: UNIVERSE_DB_CONNECTION_STRING must point at localhost. Set RESTORE_TARGET_DB_CONNECTION_STRING to restore into an empty database elsewhere.`,
    );
  }
}
const targetDb = decodeURIComponent(new URL(targetUrl).pathname.slice(1));
if (!targetDb || targetDb === 'postgres') {
  fail('the target connection string must name the database, e.g. /universe');
}

step('Checking the target');
const maintenanceUrl = withDatabase(targetUrl, 'postgres');
const targetMajor = serverMajor(maintenanceUrl);
if (targetMajor < manifest.serverMajor) {
  fail(
    `the backup is from Postgres ${manifest.serverMajor} but the target runs ${targetMajor}; restore into ${manifest.serverMajor} or newer`,
  );
}
const dumpMajor = Number(
  /\(PostgreSQL\)\s+(\d+)/.exec(manifest.pgDumpVersion)?.[1] ??
    manifest.serverMajor,
);
// pg_restore reads archives from its own version and older.
const image = `postgres:${Math.max(targetMajor, dumpMajor)}-alpine`;

const available = psqlValue(
  image,
  maintenanceUrl,
  "select string_agg(name, ',') from pg_available_extensions",
).split(',');
const missing = manifest.extensions.filter((name) => !available.includes(name));
if (missing.length > 0) {
  fail(
    `the target server lacks extensions the backup uses: ${missing.join(', ')}. Use one with them, e.g. the pgvector image.`,
  );
}

if (!recreate) {
  const exists = psqlValue(
    image,
    maintenanceUrl,
    `select 1 from pg_database where datname = '${targetDb.replaceAll("'", "''")}'`,
  );
  if (exists !== '1') {
    fail(`${describe(targetUrl)} doesn't exist; create it first`);
  }
  const tables = psqlValue(
    image,
    targetUrl,
    `select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema')
       and n.nspname !~ '^pg_(toast|temp)'`,
  );
  if (tables !== '0') {
    fail(
      `${describe(targetUrl)} already has ${tables} table(s); restore only into an empty database`,
    );
  }
}

const { withData, excluded, unclassified } = manifest.tables;
console.log(
  `  from ${bucket}/${chosen.key} (${formatBytes(manifest.sizeBytes)}, ${manifest.finishedAt}, Postgres ${manifest.serverVersion})`,
);
console.log(
  `       rows of ${withData.length} tables; ${excluded.length + unclassified.length} come back empty`,
);
console.log(
  `  into ${describe(targetUrl)} (Postgres ${targetMajor})${recreate ? ', which is dropped first' : ''}`,
);
for (const problem of manifest.problems) {
  console.log(chalk.yellow(`  warning: ${problem}`));
}

if (!args.yes) {
  if (!stdin.isTTY) fail('pass --yes to restore without a prompt');
  const rl = createInterface({ input: stdin, output: stdout });
  const answer = await rl.question(
    chalk.yellow(`Type 'restore' to restore into ${targetDb}: `),
  );
  rl.close();
  if (answer.trim() !== 'restore') fail('cancelled');
}

// MARK: restore

rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });
// fail() exits the process, which skips `finally`, so the dump is also removed on exit, Ctrl+C
// included.
removeOnExit(workDir);
try {
  step('Downloading');
  const file = basename(chosen.key);
  await download(chosen.key, join(workDir, file), manifest.sha256);

  if (recreate) {
    step(`Recreating ${targetDb}`);
    const quotedDb = quoteIdentifier(targetDb);
    psqlValue(
      image,
      maintenanceUrl,
      `drop database if exists ${quotedDb} with (force)`,
    );
    psqlValue(image, maintenanceUrl, `create database ${quotedDb}`);
  }

  step('Restoring');
  // The source's roles may not exist here, so everything is owned by whoever we connect as.
  pgRun(
    image,
    targetUrl,
    'pg_restore',
    [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--jobs=4',
      `/work/${file}`,
    ],
    { mount: workDir },
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

if (args.migrate) {
  // The dump carries drizzle's migrations table, so this applies only what this branch adds.
  step('Running migrations');
  const migrate = spawnSync('pnpm', ['exec', 'tsx', './src/lib/migrate.ts'], {
    cwd: projectDir,
    env: { ...process.env, UNIVERSE_DB_CONNECTION_STRING: targetUrl },
    // No TTY, so migrate.ts doesn't prompt.
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (migrate.status !== 0) {
    fail("migrations failed; the data is restored, but at the backup's schema");
  }
}

step('Analyzing');
psqlValue(image, targetUrl, 'analyze');

console.log(
  `\n${chalk.green(`Restored ${chosen.key} into ${describe(targetUrl)}.`)}`,
);
