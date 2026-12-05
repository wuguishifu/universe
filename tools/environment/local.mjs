// Reads the committed local files (tools/environment/local) that stand in for Infisical when the
// root `.env` sets SECRETS_SOURCE=local. Paths are relative to the repo root.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { parse as parseYaml } from 'yaml';

export const LOCAL_DIR = 'tools/environment/local';
export const SECRETS_FILE = join(LOCAL_DIR, 'secrets.yaml');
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

/** Fills in the `${NAME}` references in each value from `shared`. */
const interpolate = (values, shared, source) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
        if (!(name in shared)) {
          throw new Error(
            `${source}: \${${name}} is not defined in shared.env`,
          );
        }
        return shared[name];
      }),
    ]),
  );

/** Parses a dotenv file and fills in its `${NAME}` references, or returns undefined if it's missing. */
export const readLocalFile = (file, shared) => {
  const values = parseFile(file);
  return values && interpolate(values, shared, file);
};

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * secrets.yaml as a Map of secrets path (e.g. `platform/s3`) to its values, with `${NAME}`
 * references filled in. Every value is a string: the failsafe schema reads `true`, numbers and
 * blanks as strings rather than booleans, numbers and nulls.
 */
export const loadSecrets = (shared) => {
  if (!existsSync(SECRETS_FILE)) throw new Error(`${SECRETS_FILE} missing`);
  const document = parseYaml(readFileSync(SECRETS_FILE, 'utf8'), {
    schema: 'failsafe',
  });
  if (!isPlainObject(document)) {
    throw new Error(`${SECRETS_FILE} must map secrets paths to their values`);
  }
  return new Map(
    Object.entries(document).map(([path, values]) => {
      const source = `${SECRETS_FILE} (${path})`;
      if (!isPlainObject(values)) {
        throw new Error(`${source} must be a map of KEY: value`);
      }
      for (const [key, value] of Object.entries(values)) {
        if (
          !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ||
          typeof value !== 'string'
        ) {
          throw new Error(`${source}: ${key} must be a KEY: value pair`);
        }
      }
      return [path.replace(/^\//, ''), interpolate(values, shared, source)];
    }),
  );
};

/** Formats values as dotenv lines, quoting the few that need it. */
export const toDotenvLines = (values) =>
  Object.entries(values).map(([key, value]) => {
    if (/^[^\s#'"`\\]*$/.test(value)) return `${key}=${value}`;
    if (!value.includes("'") && !value.includes('\n'))
      return `${key}='${value}'`;
    throw new Error(`can't write ${key} to a dotenv file: unsupported value`);
  });
