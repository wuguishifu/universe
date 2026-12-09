/**
 * Postgres client tools run in Docker, for the scripts that copy whole databases (`db:seed`,
 * `db:restore-backup`), so nothing needs installing locally and the tools' version can match the
 * server's.
 */
import chalk from 'chalk';

import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { rmSync } from 'node:fs';
import { exit } from 'node:process';

export const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

export const fail = (message: string): never => {
  console.error(chalk.red(`error: ${message}`));
  exit(1);
};

export const step = (message: string) =>
  console.log(`\n${chalk.cyan(`▶ ${message}`)}`);

/** Inside a container localhost is the container, so local servers are reached via the host. */
export const forDocker = (url: string) => {
  const parsed = new URL(url);
  if (LOCAL_HOSTS.includes(parsed.hostname)) {
    parsed.hostname = 'host.docker.internal';
  }
  return parsed.toString();
};

export const withDatabase = (url: string, database: string) => {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
};

/** Only the host and database, for printing. */
export const describe = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`;
};

/**
 * Whether a connection string can only reach this machine. libpq connects to a `host` or
 * `hostaddr` parameter in place of the URL's host, so a string with either never counts as local.
 */
export const isLocal = (url: string) => {
  const parsed = new URL(url);
  return (
    LOCAL_HOSTS.includes(parsed.hostname) &&
    !parsed.searchParams.has('host') &&
    !parsed.searchParams.has('hostaddr')
  );
};

/**
 * Runs a Postgres client tool in Docker. The connection string goes in through the environment
 * rather than argv so the password doesn't show up in `ps`. Runs as us, so files it writes in
 * `mount` (mounted at /work) are ours.
 */
export const pgRun = (
  image: string,
  url: string,
  command: string,
  extraArgs: string[],
  options: { capture?: boolean; mount?: string } = {},
) => {
  // Mounted only when needed: Docker recreates a missing mount source, which would bring a
  // directory back after it's been removed.
  const mount = options.mount ? ['-v', `${options.mount}:/work`] : [];
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;
  const spawnOptions: SpawnSyncOptions = {
    env: { ...process.env, PG_DOCKER_DB_URL: forDocker(url) },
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
      'PG_DOCKER_DB_URL',
      // psql wants a writable HOME for its history under an arbitrary uid.
      '-e',
      'HOME=/tmp',
      ...mount,
      image,
      'sh',
      '-c',
      `exec ${command} --dbname="$PG_DOCKER_DB_URL" "$@"`,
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

export const psqlValue = (image: string, url: string, sql: string) =>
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

export const serverMajor = (url: string) =>
  Math.floor(
    Number(psqlValue('postgres:alpine', url, 'show server_version_num')) /
      10000,
  );

/**
 * Removes `dir` when the process exits: `fail` calls `process.exit`, which skips `finally` blocks.
 * Ctrl+C, `kill` and a closed terminal exit through here too, rather than killing the process
 * outright. Only SIGKILL (or a crash of Node itself) leaves `dir` behind.
 */
export const removeOnExit = (dir: string) => {
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  // 128 + the signal's number, as a shell reports a process the signal killed.
  process.once('SIGINT', () => exit(130));
  process.once('SIGTERM', () => exit(143));
  process.once('SIGHUP', () => exit(129));
};

export const quoteIdentifier = (name: string) =>
  `"${name.replaceAll('"', '""')}"`;
