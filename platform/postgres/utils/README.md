# postgres-utils

Developer tooling for the Universe Postgres database: a local container and migrations. Kept apart
from the schema libs because it needs privileged credentials.

## Local database

`nx docker postgres-utils` starts Postgres (container `universe-db`) and pgAdmin, and seeds the
database. The image includes pgvector, which the `insights` schema's migration enables; a server
without it fails that migration.

```sh
docker exec -it universe-db psql --username postgres --dbname universe
```

pgAdmin is at http://localhost:5050 (`admin@universe.dev` / `admin`); its preconfigured server needs
no password.

## Migrations

Each Postgres schema is its own lib, next to the project that owns it (`projects/finance/db-schema`,
`platform/analytics/db-schema`, `platform/postgres/queue-schema`, ...), so a schema change only marks
the apps that import it as affected. [`drizzle.config.ts`](drizzle.config.ts) reads them all with
globs; a new schema lib goes in `<project>/db-schema/src/schema.ts` so they match it. Migrations stay
in one folder here, since one image applies them all.

Change a schema, then:

1. `nx migrate:generate postgres-utils`
2. Review the generated SQL.
3. `nx migrate:run postgres-utils`

Migrations run against `UNIVERSE_DB_CONNECTION_STRING` from `.env.local`; check it before running.

Every migration must work with the code that's already running, since services and migrations
ship separately: add columns and tables first, ship the code that uses them, and drop old ones in a
later migration.

`migrate.ts` takes a Postgres advisory lock, so concurrent runs wait for each other. Without a TTY
it skips the confirmation prompt. `MIGRATIONS_DIR` overrides where it reads migrations from.

The `Dockerfile` packages migrations as a runnable image. `nx bundle:migrate postgres-utils` builds
its contents into `dist/platform/postgres/migrations`.

## Seeding from production

`nx db:seed postgres-utils` replaces your local database with a copy of production's, then runs
this branch's migrations on top. The copy includes drizzle's migrations table, so only the
migrations production hasn't run yet are applied, which also tries them on real data.

```sh
nx db:seed postgres-utils
nx db:seed postgres-utils --args="--email you@example.com --yes"
```

- **Target:** `UNIVERSE_DB_CONNECTION_STRING` from `.env.local`. The seed refuses any host but
  localhost, and drops the database before restoring into it.
- **Source:** `SEED_SOURCE_DB_CONNECTION_STRING` if set, otherwise `UNIVERSE_DB_CONNECTION_STRING`
  from the `prod` Infisical environment (log in with `nx auth environment`).
- **Users:** `finance.items.user_id` holds Convex user ids, so production's items are handed to one
  user on the Convex deployment `platform/convex/app/.env.local` points at: the one given by
  `--email` or `--user`, or the only user there. Every other table is copied as-is.
- `pg_dump` and `pg_restore` run in Docker, in the `postgres` image matching the local server's
  major version, which must be at least production's and have its extensions (pgvector).

The copy is all of production's data, including bank transactions and Discord messages. The dump
sits in `tmp/postgres-seed` only while the seed runs. Some things still don't work against the
copy: Plaid access tokens are encrypted with production's key, so refreshing finance items fails,
and insights images point at objects only production's bucket has.

## Backup and restore

[`scripts/backup.sh`](scripts/backup.sh) dumps a whole server (roles with their password hashes,
then every database) and [`scripts/restore.sh`](scripts/restore.sh) loads that into a fresh server.
Together they move data to a server you can't upgrade in place, such as a different major version
or an image with extra extensions (pgvector). They connect with the standard libpq variables
(`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE`) as a superuser, and need only Docker: the
client tools run in the `postgres` image matching each server's major version.

```sh
# stop the services that write to it first
PGHOST=<old host> PGUSER=<user> PGPASSWORD=<password> nx db:backup postgres-utils -- tmp/postgres-backups/before-upgrade
PGHOST=<new host> PGUSER=<user> PGPASSWORD=<password> nx db:restore postgres-utils -- tmp/postgres-backups/before-upgrade
```

Restore refuses a server where any of the backed-up databases already has tables, and finishes by
comparing every table's row count with the backup's. The backup holds password hashes; `tmp/` is
gitignored.

## Restoring a backup from the bucket

`nx db:restore-backup postgres-utils` restores a backup that
[postgres-backups-service](../backups-service) wrote. It reads the bucket with the same
`BACKUP_S3_*` variables as the service (see [`.env.example`](.env.example)), and checks the dump's
SHA-256 against its manifest before restoring.

```sh
nx db:restore-backup postgres-utils --args="--list"
nx db:restore-backup postgres-utils                         # the newest backup
nx db:restore-backup postgres-utils --args="--prefix daily/ --migrate"
nx db:restore-backup postgres-utils --args="--key <key from --list> --yes"
```

- **Target:** `UNIVERSE_DB_CONNECTION_STRING` from `.env.local`, which must be on localhost and is
  dropped and created again first. To restore anywhere else, such as a new server after losing the
  old one, set `RESTORE_TARGET_DB_CONNECTION_STRING` to an existing database with no tables; it
  isn't dropped.
- `--migrate` runs this branch's migrations afterwards, as `db:seed` does. Leave it out to restore
  the database exactly as it was backed up.
- Only the tables the service's config allows come back with rows. The rest exist but are empty.
- `pg_restore` runs in Docker, in the `postgres` image for the newer of the target's and the dump's
  major versions. The target needs the backup's extensions (pgvector).
