// Starts or stops a stack definition (see README.md). Run through a stack's own nx targets:
//
//   node --import @swc-node/register/esm-register libs/stack/src/cli.ts up <definition file>
//   node --import @swc-node/register/esm-register libs/stack/src/cli.ts down <definition file>
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { down, up, watch } from './lib/runner/run';
import type { StackDefinition } from './lib/stack';

function workspaceRootFrom(start: string): string {
  let dir = start;
  while (!existsSync(resolve(dir, 'nx.json'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Not inside the nx workspace');
    dir = parent;
  }
  return dir;
}

function defaultExport(module: unknown): unknown {
  return typeof module === 'object' && module !== null && 'default' in module
    ? module.default
    : undefined;
}

function isStackDefinition(value: unknown): value is StackDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    'build' in value &&
    typeof value.build === 'function'
  );
}

async function main(): Promise<number> {
  const [command, file, pid] = process.argv.slice(2);
  const workspaceRoot = workspaceRootFrom(process.cwd());

  // started by `up` itself, with the stack's name rather than its file
  if (command === 'watch' && file && pid) {
    await watch(workspaceRoot, file, Number(pid));
    return 0;
  }

  if ((command !== 'up' && command !== 'down') || !file) {
    process.stderr.write('Usage: cli.ts up|down <stack definition file>\n');
    return 2;
  }
  const module: unknown = await import(
    pathToFileURL(resolve(workspaceRoot, file)).href
  );
  const definition = defaultExport(module);
  if (!isStackDefinition(definition)) {
    process.stderr.write(`${file} has no default export from defineStack()\n`);
    return 2;
  }

  if (command === 'up') return up(workspaceRoot, definition);
  await down(workspaceRoot, definition.name);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exit(1);
  },
);
