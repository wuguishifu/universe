// No imports, so the spec can run this file on Node's type stripping.

/** Connection string parameters and the libpq variables that carry them. */
const PARAMETER_VARIABLES: Record<string, string> = {
  sslmode: 'PGSSLMODE',
  sslrootcert: 'PGSSLROOTCERT',
  sslcert: 'PGSSLCERT',
  sslkey: 'PGSSLKEY',
  connect_timeout: 'PGCONNECT_TIMEOUT',
  application_name: 'PGAPPNAME',
  options: 'PGOPTIONS',
};

/**
 * The libpq environment variables for a `postgres://` connection string, so pg_dump gets the
 * password from its environment rather than its arguments, where anything that can list processes
 * sees it.
 *
 * @throws for a parameter libpq has no variable for, rather than dropping it silently.
 */
export function libpqEnvironment(
  connectionString: string,
): Record<string, string> {
  const url = new URL(connectionString);
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`Not a postgres:// connection string (${url.protocol})`);
  }
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!database) throw new Error('The connection string names no database');

  const env: Record<string, string> = {
    // IPv6 hosts come bracketed in a URL, and libpq wants them bare.
    PGHOST: decodeURIComponent(url.hostname.replace(/^\[(.*)\]$/, '$1')),
    PGPORT: url.port || '5432',
    PGDATABASE: database,
  };
  if (url.username) env['PGUSER'] = decodeURIComponent(url.username);
  if (url.password) env['PGPASSWORD'] = decodeURIComponent(url.password);
  for (const [key, value] of url.searchParams) {
    const variable = PARAMETER_VARIABLES[key];
    if (!variable) {
      throw new Error(
        `The connection string's "${key}" parameter can't be passed to pg_dump; it takes ${Object.keys(PARAMETER_VARIABLES).join(', ')}`,
      );
    }
    env[variable] = value;
  }
  return env;
}

/** A pg_dump pattern that matches exactly this table: quoted, so nothing in it is a wildcard. */
export function exactTablePattern(schema: string, table: string): string {
  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
  return `${quote(schema)}.${quote(table)}`;
}

/**
 * A custom-format dump of the whole database to stdout, without the rows of `withoutData`. The
 * schema of every table is always there, so a restore gives a complete database.
 */
export function pgDumpArgs(
  withoutData: { schema: string; table: string }[],
): string[] {
  return [
    '--format=custom',
    '--no-password',
    // A dump waits for the locks it needs, e.g. behind a migration. Fail instead, so the job retries
    // rather than holding up the migration's own lock queue.
    '--lock-wait-timeout=60s',
    ...withoutData.map(
      ({ schema, table }) =>
        `--exclude-table-data=${exactTablePattern(schema, table)}`,
    ),
  ];
}

/** "pg_dump (PostgreSQL) 18.1 (Debian 18.1-1.pgdg13+1)" → 18. */
export function pgDumpMajor(versionOutput: string): number | null {
  const match = /\(PostgreSQL\)\s+(\d+)/.exec(versionOutput);
  return match?.[1] ? Number(match[1]) : null;
}
