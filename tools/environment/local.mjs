// Reads the committed local files (tools/environment/local) that stand in for Infisical when the
// root `.env` sets SECRETS_SOURCE=local. Paths are relative to the repo root.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';

export const LOCAL_DIR = 'tools/environment/local';
export const OVERRIDES_FILE = join(LOCAL_DIR, 'overrides.env');
export const CONVEX_APP_DIR = 'platform/convex/app';
export const CONVEX_ENV_FILE = join(CONVEX_APP_DIR, '.env.local');
// where `nx up environment` keeps a cloud deployment's `.env.local` while the local one is in use
export const CONVEX_CLOUD_ENV_BACKUP = join(CONVEX_APP_DIR, '.env.local.cloud');

const parseFile = (file) =>
  existsSync(file) ? dotenv.parse(readFileSync(file)) : undefined;

/** shared.env with overrides.env on top: the values `${NAME}` can refer to. */
export const loadShared = () => {
  const shared = parseFile(join(LOCAL_DIR, 'shared.env'));
  if (!shared) throw new Error(`${LOCAL_DIR}/shared.env missing`);
  return { ...shared, ...loadOverrides() };
};

/** The gitignored overrides.env, applied last to every key an app already has. */
export const loadOverrides = () => parseFile(OVERRIDES_FILE) ?? {};

/** Parses a local file and fills in its `${NAME}` references, or returns undefined if it's missing. */
export const readLocalFile = (file, shared) => {
  const values = parseFile(file);
  if (!values) return undefined;
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
        if (!(name in shared)) {
          throw new Error(`${file}: \${${name}} is not defined in shared.env`);
        }
        return shared[name];
      }),
    ]),
  );
};

/** The local stand-in for an Infisical secrets path, e.g. `platform/s3` → local/platform/s3.env. */
export const readSecretsPath = (path, shared) =>
  readLocalFile(join(LOCAL_DIR, `${path}.env`), shared);

/** Formats values as dotenv lines, quoting the few that need it. */
export const toDotenvLines = (values) =>
  Object.entries(values).map(([key, value]) => {
    if (/^[^\s#'"`\\]*$/.test(value)) return `${key}=${value}`;
    if (!value.includes("'") && !value.includes('\n'))
      return `${key}='${value}'`;
    throw new Error(`can't write ${key} to a dotenv file: unsupported value`);
  });
