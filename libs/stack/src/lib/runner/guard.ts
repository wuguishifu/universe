import dotenv from 'dotenv';

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface LeakCheck {
  workspaceRoot: string;
  /** Relative to the workspace root. */
  projectRoot: string;
  target: string;
  configuration?: string;
  /** Exactly what the process is started with from the stack. */
  env: Record<string, string>;
}

export interface Leak {
  /** Relative to the workspace root. */
  file: string;
  keys: string[];
  reason: 'unset' | 'dropped';
}

/**
 * The env files a process could read besides what the stack gives it: every file nx loads for
 * the task (see nx's `getEnvPathsForTask`), plus the `development` ones that Next and Expo load
 * on their own. The workspace root's `.env` is left out: it holds this machine's own settings
 * (paths to local tools and models), not where any service is deployed.
 */
export function envFilesFor({
  projectRoot,
  target,
  configuration,
}: Pick<LeakCheck, 'projectRoot' | 'target' | 'configuration'>): string[] {
  const identifiers = [
    ...(configuration ? [`${target}.${configuration}`, configuration] : []),
    target,
    'development',
  ];
  const variants = (dir: string) => {
    const path = dir ? `${dir}/` : '';
    return [
      ...identifiers.flatMap((id) => [
        `${path}.env.${id}.local`,
        `${path}.env.${id}`,
        `${path}.${id}.local.env`,
        `${path}.${id}.env`,
      ]),
      `${path}.env.local`,
      `${path}.local.env`,
      `${path}.env`,
    ];
  };
  const files = [...variants(projectRoot), ...variants('')].filter(
    (file) => file !== '.env',
  );
  return [...new Set(files)];
}

function readEnvFile(path: string): Record<string, string> | undefined {
  return existsSync(path) ? dotenv.parse(readFileSync(path)) : undefined;
}

/**
 * Finds values a process would get from env files instead of from the stack. Those files usually
 * point at a deployed environment (`nx setup environment` writes them), so a key the stack forgets
 * would quietly connect a local process to a deployed database or bucket.
 *
 * - `unset`: a file sets a key the stack doesn't. The stack's own values always win, so only
 *   keys it leaves out can come from a file.
 * - `dropped`: nx removes any value equal to the one in the root `.env` before starting a task,
 *   so a file's different value for that key would take its place.
 */
export function findLeaks(check: LeakCheck): Leak[] {
  const rootEnv = readEnvFile(join(check.workspaceRoot, '.env')) ?? {};
  const leaks: Leak[] = [];

  for (const file of envFilesFor(check)) {
    const values = readEnvFile(join(check.workspaceRoot, file));
    if (!values) continue;

    const unset = Object.keys(values).filter((key) => !(key in check.env));
    if (unset.length > 0)
      leaks.push({ file, keys: unset.sort(), reason: 'unset' });

    const dropped = Object.entries(values)
      .filter(
        ([key, value]) =>
          key in check.env &&
          check.env[key] === rootEnv[key] &&
          value !== check.env[key],
      )
      .map(([key]) => key);
    if (dropped.length > 0) {
      leaks.push({ file, keys: dropped.sort(), reason: 'dropped' });
    }
  }

  return leaks;
}

export function describeLeaks(name: string, leaks: Leak[]): string {
  const lines = leaks.map(({ file, keys, reason }) =>
    reason === 'unset'
      ? `  ${file} sets ${keys.join(', ')}, which the stack doesn't`
      : `  ${file} would replace ${keys.join(', ')}: nx drops the stack's value because it matches the root .env`,
  );
  return [
    `${name} would read values from env files instead of the stack:`,
    ...lines,
    "Set every one of these in its env (unset() for any it doesn't use), or change the value.",
  ].join('\n');
}
