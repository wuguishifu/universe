import { type Postgres, type Stack, type Task, unset } from '@libs/stack';

/** Runs every Postgres migration (postgres-utils) before the services start. */
export function migrations(
  s: Stack,
  { postgres }: { postgres: Postgres },
): Task {
  return s.run('postgres-utils', 'migrate:run', {
    name: 'migrations',
    env: () => ({
      ...postgres.env(),
      // its env file has the backups bucket's keys for its other targets
      ...unset(
        'BACKUP_S3_ACCESS_KEY_ID',
        'BACKUP_S3_BUCKET',
        'BACKUP_S3_ENDPOINT',
        'BACKUP_S3_SECRET_ACCESS_KEY',
      ),
    }),
  });
}
