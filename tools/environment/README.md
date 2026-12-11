# environment

This library writes every app's `.env.local`. Secrets come from one of two sources, picked by `SECRETS_SOURCE` in the root `.env`:

- **`infisical`** (default): secrets from an Infisical instance (see the `auth` target in `project.json`).
- **`local`**: a Docker stack on your own machine (Postgres, Redis, Garage for S3, and a self-hosted Convex backend), plus committed local values in [`local/`](./local). Needs nothing else.

## Local setup

1. Install [Docker](https://docs.docker.com/get-docker/), then `pnpm install`.

1. Copy the root `.env.example` file to `.env` and set `SECRETS_SOURCE=local`.

1. Start the stack. This also writes every app's `.env.local`.

   ```sh
   nx up environment
   ```

1. Give your email access to every app. Accounts are invite-only, even locally.

   ```sh
   nx grant environment --email=you@example.com
   ```

1. Run whatever you're working on, e.g. `nx serve convex-app` alongside `nx dev janktm-web`. Sign up with the email you granted. The verification code isn't emailed: it's printed in the Convex logs, which show up in `nx serve convex-app` and the dashboard.

| Service          | Where                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| Convex           | `http://127.0.0.1:3210` (HTTP actions on `:3211`)                                                            |
| Convex dashboard | `http://localhost:6791`, signed in with `CONVEX_SELF_HOSTED_ADMIN_KEY` from `platform/convex/app/.env.local` |
| Postgres         | `localhost:5432`, user `postgres`, no password, database `universe`                                          |
| Redis            | `localhost:6379`                                                                                             |
| Garage (S3)      | `http://localhost:3900`, region `garage`; the key and buckets are in `local/shared.env`                      |

`nx down environment` stops the stack and keeps its data. `nx destroy environment` deletes the data too; run `nx up environment` afterwards to start fresh.

### What's in `local/`

| File            | What it holds                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `secrets.yaml`  | One entry per Infisical secrets path, with local values for its keys. This is what each app's `.env.local` is built from. |
| `shared.env`    | Ports, the Garage key and buckets, and service tokens, referenced as `${NAME}` from the other files.                      |
| `convex.env`    | Environment variables for the local Convex deployment.                                                                    |
| `overrides.env` | Your own values (gitignored, see below).                                                                                  |

### Your own values: `local/overrides.env`

Anything that needs a real third-party account is blank in `local/`: Discord bot tokens, the Gemini key, Expo, Daikin, GitHub, Resend. Apps that depend on those still start, but those features won't work until you add your own key. Put them in `tools/environment/local/overrides.env`. It's gitignored, and every key in it replaces that key in every app that has it:

```sh
DISCORD_TOKEN=your-dev-bot-token
GEMINI_API_KEY=...

# a port that clashes with something you already run
REDIS_PORT=6380
```

Rerun `nx up environment` (or just `nx setup environment` if only app values changed) to apply it.

Service-to-service tokens (`API_TOKEN`s, `*_CONVEX_SECRET`s) are committed in `local/shared.env`, since they only guard your own machine and have to match on both ends. Each one is defined once there and referenced as `${NAME}` from the other files.

### What `nx up environment` does

It's idempotent, so rerun it whenever `local/` changes:

1. Starts `docker-compose.yml` (project `universe-local`).
1. Garage: assigns the node's layout, imports the key from `shared.env`, creates `GARAGE_BUCKETS`.
1. Postgres: creates the `universe` database.
1. Points `platform/convex/app/.env.local` at the local backend. If that file pointed at a cloud deployment, it's kept as `.env.local.cloud`, and `nx setup environment` restores it when you switch back to `SECRETS_SOURCE=infisical`.
1. Writes every app's `.env.local` (`nx setup environment`).
1. Runs the Postgres migrations.
1. Sets the Convex deployment's environment variables from `local/convex.env` and, the first time, the Convex Auth keys.
1. Pushes the Convex functions.

## Infisical setup

1. Install the [Infisical CLI](https://infisical.com/docs/cli/overview) and log in with `nx auth environment`.
1. Copy the root `.env.example` file to `.env`.
1. Run `nx setup environment`.

With `ENVIRONMENT=development`, apps with `hasConvex` get the URLs of the deployment `platform/convex/app/.env.local` points at. With `ENVIRONMENT=production`, they get the production deployment's URLs from `convexProduction` in [`config.json`](./config.json).

## Adding an app

Add an `environment-config.json` to the root of any app that needs environment variables. The setup command finds these files (including uncommitted ones) and writes a `.env.local` next to each.

```json
{
  "$schema": "../../../tools/environment/environment-config.schema.json",
  "secretsPaths": ["projects/portfolio/web"],
  "hasConvex": true,
  "publicPrefix": "NEXT_PUBLIC_"
}
```

`secretsPaths` lists the Infisical paths to load secrets from. Paths are applied in order, so a key in a later path overrides the same key in an earlier one. Omit it if the app has no secrets.

A path that only some environments have in Infisical is an object naming them, so the others don't fail looking for it:

```json
"secretsPaths": [{ "path": "projects/clipper/desktop", "environments": ["development"] }]
```

**Every secrets path also needs a local stand-in** in [`local/secrets.yaml`](./local/secrets.yaml), under the same path and with the same keys:

```yaml
projects/portfolio/web:
  # Only needed for the GitHub activity section; bring your own in overrides.env.
  GITHUB_TOKEN:
  PRISMIC_REVALIDATE_SECRET: local-prismic-revalidate-secret
```

Use local values, `${NAME}` references to `local/shared.env`, or a blank value with a comment for anything that needs a real third-party account. With `SECRETS_SOURCE=local`, the setup command fails if a path is missing. The same goes for a new Convex deployment variable: add it to `local/convex.env`.

All keys are optional; see [`environment-config.schema.json`](./environment-config.schema.json) for what they do. Unknown keys cause the setup command to fail.
