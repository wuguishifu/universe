#!/usr/bin/env node
/**
 * `shadcn add`, then the fixes this monorepo needs after it:
 *   - imports between this lib's files are relative (the Nx boundary rule forbids
 *     `@libs/web-ui/...` inside the lib), and `cn` comes from the `cn` package
 *   - dependencies live in the root package.json, not the lib's
 *   - prettier and eslint --fix on what changed
 *
 * Usage: nx run web-ui:shadcn-add --args="badge item"   (any `shadcn add` flags work too)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const lib = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(lib, '../../..');
const args = process.argv.slice(2);
if (!args.some((arg) => !arg.startsWith('-'))) {
  console.error('Name at least one component, e.g. --args="badge"');
  process.exit(1);
}

const run = (cmd, cmdArgs, cwd) =>
  execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
const git = (...gitArgs) =>
  execFileSync('git', gitArgs, { cwd: root, encoding: 'utf8' });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const libPackage = join(lib, 'package.json');
const depsBefore = readJson(libPackage).dependencies ?? {};

run('pnpm', ['exec', 'shadcn', 'add', ...args], lib);

// Files the CLI wrote or changed under src/.
const changed = git('status', '--porcelain', '--', join(lib, 'src'))
  .split('\n')
  .map((line) => line.slice(3).trim())
  .filter((path) => /\.(ts|tsx)$/.test(path))
  .map((path) => join(root, path));

// The aliases in components.json, as the CLI writes them, and where they point.
const aliases = [
  ['@libs/web-ui/ui/', join(lib, 'src/lib/ui/')],
  ['@libs/web-ui/hooks/', join(lib, 'src/lib/')],
];
for (const file of changed) {
  const source = readFileSync(file, 'utf8');
  let next = source.replace(/(['"])@libs\/web-ui\/cn\1/g, "'cn'");
  for (const [alias, dir] of aliases) {
    next = next.replace(
      new RegExp(`(['"])${alias.replaceAll('/', '\\/')}([\\w-]+)\\1`, 'g'),
      (_, quote, name) => {
        const path = relative(dirname(file), join(dir, name));
        return `${quote}${path.startsWith('.') ? path : `./${path}`}${quote}`;
      },
    );
  }
  if (next !== source) writeFileSync(file, next);
}

// Move dependencies the CLI added to the lib's package.json to the root one.
const pkg = readJson(libPackage);
const added = Object.entries(pkg.dependencies ?? {}).filter(
  ([name]) => !(name in depsBefore),
);
if (added.length) {
  for (const [name] of added) delete pkg.dependencies[name];
  if (!Object.keys(pkg.dependencies).length) delete pkg.dependencies;
  writeFileSync(libPackage, `${JSON.stringify(pkg, null, 2)}\n`);
  const rootDeps = readJson(join(root, 'package.json')).dependencies ?? {};
  const missing = added
    .filter(([name]) => !(name in rootDeps))
    .map(([name, range]) => `${name}@${range}`);
  if (missing.length) run('pnpm', ['add', '-w', ...missing], root);
  else run('pnpm', ['install'], root);
}

if (changed.length) {
  run('pnpm', ['exec', 'prettier', '--write', ...changed], root);
  run('pnpm', ['exec', 'eslint', '--fix', ...changed], root);
  console.log(
    `\nExport anything new from src/lib/ui/index.ts, and check the diff:\n  git diff -- ${relative(root, join(lib, 'src'))}`,
  );
}
