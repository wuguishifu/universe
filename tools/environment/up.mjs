// Starts the local stack (docker-compose.yml) and gets it ready to use. Every step is idempotent,
// so this is also how to pick up changes to tools/environment/local:
//
// 1. Garage: assigns the single node's layout, imports the committed key, creates the buckets
//    (and sets CORS on the album's incoming bucket)
// 2. Postgres: creates the `universe` database
// 3. Convex: points platform/convex/app/.env.local at the local backend (keeping a cloud
//    deployment's file as .env.local.cloud), then writes every app's .env.local (setup.mjs)
// 4. Runs the Postgres migrations
// 5. Sets the Convex deployment's environment variables (local/convex.env) and auth keys
// 6. Pushes the Convex functions
//
// Usage: nx up environment (see tools/environment/README.md)
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

import {
  CONVEX_APP_DIR,
  CONVEX_CLOUD_ENV_BACKUP,
  CONVEX_ENV_FILE,
  LOCAL_DIR,
  loadOverrides,
  loadShared,
  readLocalFile,
} from './local.mjs';

const COMPOSE_FILE = 'tools/environment/docker-compose.yml';
const GARAGE_KEY_NAME = 'local';
const CONVEX_URL = 'http://127.0.0.1:3210';
const CONVEX_SITE_URL = 'http://127.0.0.1:3211';
/** Must be in GARAGE_BUCKETS (local/shared.env). */
const ALBUM_INCOMING_BUCKET = 'janktm-album-incoming';
/** `nx dev janktm-web`. */
const JANKTM_WEB_ORIGIN = 'http://localhost:4203';

const fail = (message) => {
  console.error(`ERROR: ${message}`);
  process.exit(1);
};

const step = (message) => console.log(`\n▸ ${message}`);

process.chdir(join(dirname(fileURLToPath(import.meta.url)), '../..'));

const rootEnv = existsSync('.env') ? dotenv.parse(readFileSync('.env')) : {};
if ((rootEnv.SECRETS_SOURCE || process.env.SECRETS_SOURCE) !== 'local') {
  fail('set SECRETS_SOURCE=local in the root `.env` first (see .env.example)');
}

let shared;
try {
  shared = loadShared();
} catch (error) {
  fail(error.message);
}

/**
 * Runs a command, exiting on failure. With `capture`, returns its trimmed stdout and only shows
 * its stderr if it fails.
 */
const run = (command, args, { capture = false, cwd, env } = {}) => {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error?.code === 'ENOENT') fail(`${command} not found`);
  if (result.status !== 0) {
    if (capture) process.stderr.write(result.stderr);
    fail(`\`${command} ${args.join(' ')}\` exited with ${result.status}`);
  }
  return capture ? result.stdout.trim() : undefined;
};

/** Like run, but returns whether it succeeded instead of exiting, and stays quiet. */
const succeeds = (command, args) =>
  spawnSync(command, args, { stdio: 'ignore' }).status === 0;

// the ports in shared.env (and overrides.env) are what the compose file maps
const compose = (args, options) =>
  run('docker', ['compose', '-f', COMPOSE_FILE, ...args], {
    ...options,
    env: shared,
  });
const composeArgs = (args) => ['compose', '-f', COMPOSE_FILE, ...args];
const garageArgs = (args) =>
  composeArgs([
    'exec',
    '-T',
    '-e',
    'RUST_LOG=warn',
    'garage',
    '/garage',
    ...args,
  ]);
const garage = (args, options) => run('docker', garageArgs(args), options);
const convex = (args, options) =>
  run('npx', ['convex', ...args], { ...options, cwd: CONVEX_APP_DIR });

// MARK: containers

step('Starting containers');
compose(['up', '--detach', '--wait']);

// MARK: garage

step('Bootstrapping Garage');
const garageStatus = garage(['status'], { capture: true });
if (garageStatus.includes('NO ROLE ASSIGNED')) {
  const nodeId = garage(['node', 'id', '-q'], { capture: true }).split('@')[0];
  const layout = garage(['layout', 'show'], { capture: true });
  const version = Number(layout.match(/layout version: (\d+)/)?.[1] ?? 0);
  garage(['layout', 'assign', '-z', 'local', '-c', '10G', nodeId], {
    capture: true,
  });
  garage(['layout', 'apply', '--version', String(version + 1)], {
    capture: true,
  });
  console.log('Assigned the node layout');
}
// Garage keeps the key it imported first, and never accepts a key ID again once it's been used
// (even after deleting it), so changed S3 credentials can't be swapped in place
const keyInfo = spawnSync(
  'docker',
  garageArgs(['key', 'info', '--show-secret', GARAGE_KEY_NAME]),
  { encoding: 'utf8' },
);
if (keyInfo.status === 0) {
  if (
    !keyInfo.stdout.includes(shared.S3_ACCESS_KEY_ID) ||
    !keyInfo.stdout.includes(shared.S3_SECRET_ACCESS_KEY)
  ) {
    fail(
      `Garage's ${GARAGE_KEY_NAME} key doesn't match S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY\n` +
        "       Garage can't replace a key in place: put the old values back, or reset the local\n" +
        '       stack with `nx destroy environment` (this deletes its data) and run this again',
    );
  }
} else {
  garage(
    [
      'key',
      'import',
      '--yes',
      '-n',
      GARAGE_KEY_NAME,
      shared.S3_ACCESS_KEY_ID,
      shared.S3_SECRET_ACCESS_KEY,
    ],
    { capture: true },
  );
  console.log(`Imported the ${GARAGE_KEY_NAME} key`);
}
const buckets = (shared.GARAGE_BUCKETS ?? '').split(',').filter(Boolean);
for (const bucket of buckets) {
  if (!succeeds('docker', garageArgs(['bucket', 'info', bucket]))) {
    garage(['bucket', 'create', bucket], { capture: true });
  }
  garage(
    [
      'bucket',
      'allow',
      '--read',
      '--write',
      '--owner',
      bucket,
      '--key',
      GARAGE_KEY_NAME,
    ],
    {
      capture: true,
    },
  );
}
console.log(`Buckets: ${buckets.join(', ')}`);

// Browsers upload album files straight into the incoming bucket from janktm-web's dev server, so
// it needs CORS (the CLI can't set it: only the S3 API can).
const { PutBucketCorsCommand, S3Client } = await import('@aws-sdk/client-s3');
await new S3Client({
  endpoint: `http://localhost:${shared.GARAGE_S3_PORT}`,
  region: 'garage',
  forcePathStyle: true,
  credentials: {
    accessKeyId: shared.S3_ACCESS_KEY_ID,
    secretAccessKey: shared.S3_SECRET_ACCESS_KEY,
  },
}).send(
  new PutBucketCorsCommand({
    Bucket: ALBUM_INCOMING_BUCKET,
    CORSConfiguration: {
      CORSRules: [
        {
          AllowedOrigins: [JANKTM_WEB_ORIGIN],
          // PUT files and parts; POST creates and completes multipart uploads; DELETE aborts one.
          AllowedMethods: ['PUT', 'POST', 'DELETE'],
          AllowedHeaders: ['*'],
          // Multipart uploads need each part's ETag.
          ExposeHeaders: ['ETag'],
          MaxAgeSeconds: 3600,
        },
      ],
    },
  }),
);
console.log(
  `CORS: ${ALBUM_INCOMING_BUCKET} takes uploads from ${JANKTM_WEB_ORIGIN}`,
);

// MARK: postgres

step('Bootstrapping Postgres');
const psql = (sql) =>
  compose(['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-tAc', sql], {
    capture: true,
  });
if (psql("SELECT 1 FROM pg_database WHERE datname = 'universe'") !== '1') {
  psql('CREATE DATABASE universe');
  console.log('Created the universe database');
} else {
  console.log('The universe database already exists');
}

// MARK: convex deployment

step('Pointing the convex app at the local backend');
const currentConvexEnv = existsSync(CONVEX_ENV_FILE)
  ? dotenv.parse(readFileSync(CONVEX_ENV_FILE))
  : undefined;
if (currentConvexEnv && !currentConvexEnv.CONVEX_SELF_HOSTED_URL) {
  copyFileSync(CONVEX_ENV_FILE, CONVEX_CLOUD_ENV_BACKUP);
  console.log(
    `Kept the cloud deployment's ${CONVEX_ENV_FILE} as ${CONVEX_CLOUD_ENV_BACKUP}` +
      ' (restored by `nx setup environment` with SECRETS_SOURCE=infisical)',
  );
}
const adminKey = compose(['exec', '-T', 'convex', './generate_admin_key.sh'], {
  capture: true,
})
  .split('\n')
  .at(-1);
writeFileSync(
  CONVEX_ENV_FILE,
  [
    '# Generated by `nx up environment`: the local convex backend (tools/environment).',
    `CONVEX_SELF_HOSTED_URL=${CONVEX_URL}`,
    `CONVEX_SELF_HOSTED_ADMIN_KEY=${adminKey}`,
    '',
    `CONVEX_URL=${CONVEX_URL}`,
    '',
    `CONVEX_SITE_URL=${CONVEX_SITE_URL}`,
    '',
  ].join('\n'),
);

// MARK: app env files

step('Writing app .env.local files');
run('node', ['tools/environment/setup.mjs']);

// MARK: migrations

step('Running Postgres migrations');
run('pnpm', ['nx', 'migrate:run', 'postgres-utils', '--skip-nx-cache']);

// MARK: convex env

step('Setting Convex environment variables');
let desired;
try {
  desired = readLocalFile(join(LOCAL_DIR, 'convex.env'), shared);
} catch (error) {
  fail(error.message);
}
const overrides = loadOverrides();
for (const key of Object.keys(desired)) {
  if (key in overrides) desired[key] = overrides[key];
}

// `convex env list` prints NAME=value lines; values are single-line
const current = Object.fromEntries(
  convex(['env', 'list'], { capture: true })
    .split('\n')
    .map((line) => line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value]),
);
let changed = 0;
for (const [key, value] of Object.entries(desired)) {
  if (value === '' || current[key] === value) continue;
  convex(['env', 'set', key, value], { capture: true });
  console.log(`Set ${key}`);
  changed += 1;
}
if (changed === 0) console.log('Already up to date');
if (!current.JWKS || !current.JWT_PRIVATE_KEY) {
  console.log('Generating Convex Auth keys');
  run('node', ['tools/scripts/convex-auth-keys.mjs']);
}

// MARK: convex functions

step('Pushing Convex functions');
convex(['dev', '--once']);

console.log(`
✔ The local environment is up.

  Convex dashboard  http://localhost:${shared.CONVEX_DASHBOARD_PORT}
                    admin key: CONVEX_SELF_HOSTED_ADMIN_KEY in ${CONVEX_ENV_FILE}
  Postgres          localhost:${shared.POSTGRES_PORT} (database: universe)
  Redis             localhost:${shared.REDIS_PORT}
  Garage (S3)       http://localhost:${shared.GARAGE_S3_PORT}

Next: give yourself access to every app with
  nx grant environment --email=you@example.com
then sign up in any app; the verification code is printed in the Convex logs.
`);
