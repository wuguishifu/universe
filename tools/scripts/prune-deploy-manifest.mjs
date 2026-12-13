// Cleans the package.json that Nx's generatePackageJson emits into dist/path/to/package.json
// so it can be installed standalone in a Docker runtime stage:
// - workspace:* libs are already bundled into main.js by webpack, and their
//   "workspace:" specifiers don't resolve outside the monorepo
// - Nx copies the project's own dependencies as written, so "catalog:" specifiers
//   are swapped for their pnpm-workspace.yaml versions, which resolve without the workspace
// - @nx/webpack leaks in via webpack.config.js but is never required at runtime
//
// Usage: node tools/scripts/prune-deploy-manifest.mjs dist/path/to/package.json
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error(
    'usage: node prune-deploy-manifest.mjs dist/path/to/package.json',
  );
  process.exit(1);
}

const workspace = parse(readFileSync('pnpm-workspace.yaml', 'utf8'));
const fromCatalog = (name, spec) => {
  const catalogName = spec.slice('catalog:'.length) || 'default';
  const catalog =
    catalogName === 'default'
      ? (workspace.catalog ?? workspace.catalogs?.default)
      : workspace.catalogs?.[catalogName];
  const version = catalog?.[name];
  if (!version) {
    console.error(
      `prune-deploy-manifest: ${name}@${spec} has no entry in pnpm-workspace.yaml`,
    );
    process.exit(1);
  }
  return version;
};

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.dependencies = Object.fromEntries(
  Object.entries(manifest.dependencies ?? {})
    .filter(
      ([name, spec]) =>
        !spec.startsWith('workspace:') && name !== '@nx/webpack',
    )
    .map(([name, spec]) => [
      name,
      spec.startsWith('catalog:') ? fromCatalog(name, spec) : spec,
    ]),
);
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
