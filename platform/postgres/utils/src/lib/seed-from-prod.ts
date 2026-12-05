/**
 * Replaces the local `universe` database with a copy of production's, then runs this branch's
 * migrations on top, so local development works against real data and every new migration gets
 * tried on it first.
 *
 *   nx db:seed postgres-utils
 *   nx db:seed postgres-utils --args="--email you@example.com --yes"
 *
 * - `--email <email>`: the dev Convex user to give production's finance items to.
 * - `--user <id>`: the same, as a Convex `users` id. Without either, the only user there is.
 * - `--yes`: skip the confirmation prompt.
 *
 * The target is `UNIVERSE_DB_CONNECTION_STRING` from `.env.local`, and it must be on localhost.
 * The source is `SEED_SOURCE_DB_CONNECTION_STRING` if set, otherwise `UNIVERSE_DB_CONNECTION_STRING`
 * from the `prod` Infisical environment. pg_dump and pg_restore run in Docker, in the `postgres`
 * image matching the target's major version, so nothing needs installing locally.
 */
import chalk from 'chalk';
import z from 'zod';

import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exit, loadEnvFile, stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

const projectDir = resolve(import.meta.dirname, '..', '..');
const repoRoot = resolve(projectDir, '..', '..', '..');
// Under the gitignored tmp/, and removed when the seed ends: it holds production data.
const workDir = join(repoRoot, 'tmp', 'postgres-seed');
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

const fail = (message: string): never => {
  console.error(chalk.red(`error: ${message}`));
  exit(1);
};

const step = (message: string) =>
  console.log(`\n${chalk.cyan(`▶ ${message}`)}`);

// MARK: arguments and target

const { values: args } = parseArgs({
  options: {
    email: { type: 'string' },
    user: { type: 'string' },
    yes: { type: 'boolean', default: false },
  },
});
if (args.email && args.user) fail('pass --email or --user, not both');

const envFile = join(projectDir, '.env.local');
if (existsSync(envFile)) loadEnvFile(envFile);

if (process.env.ENVIRONMENT === 'production') {
  fail('ENVIRONMENT is production; the seed only writes to a local database');
}
const targetUrl =
  process.env.UNIVERSE_DB_CONNECTION_STRING ??
  fail(
    'UNIVERSE_DB_CONNECTION_STRING is not set. Run `nx setup environment` first.',
  );
const target = new URL(targetUrl);
if (!LOCAL_HOSTS.includes(target.hostname)) {
  fail(
    `refusing to seed ${target.hostname}: UNIVERSE_DB_CONNECTION_STRING must point at a database on localhost`,
  );
}
const targetDb = decodeURIComponent(target.pathname.slice(1));
if (!targetDb || targetDb === 'postgres') {
  fail(
    'UNIVERSE_DB_CONNECTION_STRING must name the database to replace, e.g. /universe',
  );
}

// MARK: docker

/** Inside a container localhost is the container, so local servers are reached via the host. */
const forDocker = (url: string) => {
  const parsed = new URL(url);
  if (LOCAL_HOSTS.includes(parsed.hostname)) {
    parsed.hostname = 'host.docker.internal';
  }
  return parsed.toString();
};

const withDatabase = (url: string, database: string) => {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
};

/**
 * Runs a Postgres client tool in Docker. The connection string goes in through the environment
 * rather than argv so the password doesn't show up in `ps`. Runs as us, so files it writes in
 * workDir are ours.
 */
const pgRun = (
  image: string,
  url: string,
  command: string,
  extraArgs: string[],
  options: { capture?: boolean; mountWorkDir?: boolean } = {},
) => {
  // Mounted only when needed: Docker recreates a missing mount source, which would bring the
  // dump directory back after it's been removed.
  const mount = options.mountWorkDir ? ['-v', `${workDir}:/work`] : [];
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;
  const spawnOptions: SpawnSyncOptions = {
    env: { ...process.env, SEED_DB_URL: forDocker(url) },
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  };
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--user',
      `${uid}:${gid}`,
      '--add-host=host.docker.internal:host-gateway',
      '-e',
      'SEED_DB_URL',
      // psql wants a writable HOME for its history under an arbitrary uid.
      '-e',
      'HOME=/tmp',
      ...mount,
      image,
      'sh',
      '-c',
      `exec ${command} --dbname="$SEED_DB_URL" "$@"`,
      'sh',
      ...extraArgs,
    ],
    spawnOptions,
  );
  if (result.error) fail(`couldn't run docker: ${result.error.message}`);
  if (result.status !== 0) {
    const stderr = String(result.stderr ?? '').trim();
    fail(
      `${command} exited with ${result.status}${stderr ? `\n${stderr}` : ''}`,
    );
  }
  return String(result.stdout ?? '').trim();
};

const psqlValue = (image: string, url: string, sql: string) =>
  pgRun(
    image,
    url,
    'psql',
    [
      '--no-psqlrc',
      '--quiet',
      '--tuples-only',
      '--no-align',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      sql,
    ],
    { capture: true },
  );

const serverMajor = (url: string) =>
  Math.floor(
    Number(psqlValue('postgres:alpine', url, 'show server_version_num')) /
      10000,
  );

/** Only the host and database, for printing. */
const describe = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`;
};

// MARK: source

const infisicalConfigSchema = z.object({
  infisicalDomain: z.string(),
  infisicalProjectId: z.string(),
});

const readSourceUrl = () => {
  const fromEnv = process.env.SEED_SOURCE_DB_CONNECTION_STRING;
  if (fromEnv) return fromEnv;

  const config = infisicalConfigSchema.parse(
    JSON.parse(
      readFileSync(join(repoRoot, 'tools/environment/config.json'), 'utf8'),
    ),
  );
  const result = spawnSync(
    'infisical',
    [
      'secrets',
      'get',
      'UNIVERSE_DB_CONNECTION_STRING',
      '--plain',
      '--silent',
      '--domain',
      config.infisicalDomain,
      '--projectId',
      config.infisicalProjectId,
      '--env',
      'prod',
      '--path',
      '/platform/postgres',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' },
  );
  if (result.error) {
    fail(
      `couldn't run the infisical CLI (${result.error.message}). Log in with \`nx auth environment\`, or set SEED_SOURCE_DB_CONNECTION_STRING.`,
    );
  }
  const url = result.stdout.trim();
  if (result.status !== 0 || !url) {
    fail(
      "couldn't read production's UNIVERSE_DB_CONNECTION_STRING from Infisical. Log in with `nx auth environment`, or set SEED_SOURCE_DB_CONNECTION_STRING.",
    );
  }
  return url;
};

// MARK: convex user

const convexUserSchema = z.object({
  _id: z.string(),
  email: z.string().optional(),
});

/**
 * Production's finance items belong to production's Convex users, whose ids mean nothing to the
 * Convex deployment local apps use. Resolve who should own them there before the long dump.
 */
const resolveLocalUser = (): string => {
  if (args.user) return args.user;

  const result = spawnSync(
    'npx',
    ['convex', 'data', 'users', '--format', 'jsonl', '--limit', '1000'],
    {
      cwd: join(repoRoot, 'platform/convex/app'),
      stdio: ['ignore', 'pipe', 'inherit'],
      encoding: 'utf8',
    },
  );
  if (result.error || result.status !== 0) {
    fail(
      "couldn't list the dev Convex deployment's users with `npx convex data users`. Pass --user <id> instead.",
    );
  }
  const users = result.stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => convexUserSchema.parse(JSON.parse(line)));

  if (args.email) {
    const email = args.email.toLowerCase();
    const match = users.find((user) => user.email?.toLowerCase() === email);
    return (
      match?._id ??
      fail(
        `no Convex user with email ${args.email} on the dev Convex deployment`,
      )
    );
  }
  if (users.length === 1 && users[0]) return users[0]._id;
  if (users.length === 0) {
    fail(
      'the dev Convex deployment has no users; sign up first, or pass --user <id>',
    );
  }
  const list = users.map((user) => `  ${user._id}  ${user.email ?? ''}`);
  return fail(
    `the dev Convex deployment has ${users.length} users; pick one with --email or --user:\n${list.join('\n')}`,
  );
};

// MARK: seed

const sourceUrl = readSourceUrl();
if (describe(sourceUrl) === describe(targetUrl)) {
  fail('the source and target are the same database');
}
const localUser = resolveLocalUser();

step('Checking both servers');
const sourceMajor = serverMajor(sourceUrl);
const targetMajor = serverMajor(withDatabase(targetUrl, 'postgres'));
if (targetMajor < sourceMajor) {
  fail(
    `production runs Postgres ${sourceMajor} but the local server runs ${targetMajor}; use ${sourceMajor} or newer locally`,
  );
}
// A newer pg_dump can dump an older server, and pg_restore needs to be at least as new as it.
const image = `postgres:${targetMajor}-alpine`;

const sourceExtensions = psqlValue(
  image,
  sourceUrl,
  "select string_agg(extname, ',') from pg_extension",
).split(',');
const targetExtensions = psqlValue(
  image,
  withDatabase(targetUrl, 'postgres'),
  "select string_agg(name, ',') from pg_available_extensions",
).split(',');
const missing = sourceExtensions.filter(
  (name) => name && !targetExtensions.includes(name),
);
if (missing.length > 0) {
  fail(
    `the local server lacks extensions production uses: ${missing.join(', ')}. Run one with them, e.g. the pgvector image.`,
  );
}

const sourceSize = psqlValue(
  image,
  sourceUrl,
  'select pg_size_pretty(pg_database_size(current_database()))',
);

console.log(
  `  from ${describe(sourceUrl)} (Postgres ${sourceMajor}, ${sourceSize})`,
);
console.log(
  `  into ${describe(targetUrl)} (Postgres ${targetMajor}), which is dropped first`,
);
console.log(`  finance items go to Convex user ${localUser}`);

if (!args.yes) {
  if (!stdin.isTTY) fail('pass --yes to seed without a prompt');
  const rl = createInterface({ input: stdin, output: stdout });
  const answer = await rl.question(
    chalk.yellow(`Type 'seed' to replace ${targetDb}: `),
  );
  rl.close();
  if (answer.trim() !== 'seed') fail('cancelled');
}

rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });
try {
  step('Dumping production');
  pgRun(
    image,
    sourceUrl,
    'pg_dump',
    ['--format=directory', '--jobs=4', '--file=/work/dump'],
    { mountWorkDir: true },
  );

  step(`Recreating ${targetDb}`);
  const quotedDb = `"${targetDb.replaceAll('"', '""')}"`;
  psqlValue(
    image,
    withDatabase(targetUrl, 'postgres'),
    `drop database if exists ${quotedDb} with (force)`,
  );
  psqlValue(
    image,
    withDatabase(targetUrl, 'postgres'),
    `create database ${quotedDb}`,
  );

  step('Restoring');
  // Production's roles don't exist locally, so everything is owned by whoever we connect as.
  pgRun(
    image,
    targetUrl,
    'pg_restore',
    [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--jobs=4',
      '/work/dump',
    ],
    { mountWorkDir: true },
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

// The dump carries drizzle's migrations table, so this applies only what this branch adds.
step('Running migrations');
const migrate = spawnSync('pnpm', ['exec', 'tsx', './src/lib/migrate.ts'], {
  cwd: projectDir,
  // No TTY, so migrate.ts doesn't prompt.
  stdio: ['ignore', 'inherit', 'inherit'],
});
if (migrate.status !== 0)
  fail("migrations failed; the data is restored, but at production's schema");

step('Giving finance items to the local user');
const hasItems = psqlValue(
  image,
  targetUrl,
  "select to_regclass('finance.items') is not null",
);
if (hasItems === 't') {
  const owners = psqlValue(
    image,
    targetUrl,
    'select count(distinct user_id) from finance.items',
  );
  const updated = psqlValue(
    image,
    targetUrl,
    `with updated as (update finance.items set user_id = '${localUser.replaceAll("'", "''")}' returning 1) select count(*) from updated`,
  );
  console.log(`  ${updated} item(s) from ${owners} production user(s)`);
} else {
  console.log('  no finance.items table, skipped');
}

step('Analyzing');
psqlValue(image, targetUrl, 'analyze');

console.log(`\n${chalk.green(`Seeded ${targetDb} from production.`)}`);
