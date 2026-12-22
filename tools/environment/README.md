# environment

This library writes every app's `.env.local`, with secrets from an Infisical instance (see the
`auth` target in `project.json`) for the environment the root `.env` names (`ENVIRONMENT`).

To run a project on this machine without a deployed environment, use its dev
[stack](../../libs/stack) instead (e.g. `nx up memories-dev`): it runs on its own data stores
with none of these values.

## Setup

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

All keys are optional; see [`environment-config.schema.json`](./environment-config.schema.json) for what they do. Unknown keys cause the setup command to fail.
