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
