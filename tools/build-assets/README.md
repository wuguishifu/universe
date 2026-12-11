# build-assets

Files builds need that are too big to commit live in an S3 bucket (`bucket` in
[config.json](config.json)). The repo commits a small pointer to each one instead, and builds
fetch the file it names.

- A pointer is `{ "key": "<object key>", "sha256": "<hex>" }`.
- [fetch.mjs](fetch.mjs) `<pointer.json> <out file>` downloads the object, checks its SHA-256 and
  writes it. It does nothing if the file is already there and matches. With `CI=true` a failed
  fetch exits non-zero; otherwise it warns and the build goes on without the file.
- [s3.mjs](s3.mjs) is the client, for scripts that make assets as well.

## Environment

- **CI:** `BUILD_ASSETS_S3_BUCKET`, `BUILD_ASSETS_S3_ENDPOINT`, `BUILD_ASSETS_S3_REGION`, with a
  read-only key in `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Docker builds get the key as
  BuildKit secrets (see `build-server-apps.yml`).
- **Locally:** when `BUILD_ASSETS_S3_BUCKET` isn't set, the production S3 secrets are read with the
  infisical CLI (`secretsPath` in config.json). Sign in with `nx auth environment`.

## Assets

- [projects/clipper/games](../../projects/clipper/games): the games clipper recorders detect.
