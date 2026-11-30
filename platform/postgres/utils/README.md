# postgres-utils

Developer tooling for the Universe Postgres database: a local container and migrations. Kept apart
from `postgres-db` because it needs privileged credentials.

## Local database

`nx docker postgres-utils` starts Postgres (container `universe-db`) and pgAdmin, and seeds the
database.

```sh
docker exec -it universe-db psql --username postgres --dbname universe
```

pgAdmin is at http://localhost:5050 (`admin@universe.dev` / `admin`); its preconfigured server needs
no password.

## Migrations

Change the schema in `platform/postgres/db`, then:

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
