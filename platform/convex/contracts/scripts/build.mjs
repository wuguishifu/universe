import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const packageRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(packageRoot, '../../..');
const convexAppRoot = path.join(workspaceRoot, 'platform/convex/app');
const convexAppDist = path.join(convexAppRoot, 'dist');
const outputRoot = path.join(packageRoot, 'dist');
// Gitignored, and on the same filesystem as `dist` so files can be renamed over.
const stagingParent = path.join(packageRoot, 'tmp');

const buildIndexJs = `export { api, internal, components } from './convex/_generated/api.js';
`;

const buildIndexDts = `export { api, internal, components } from './convex/_generated/api.js';
export type * from './convex/_generated/dataModel.js';
`;

const buildDataModelJs = `export {};
`;

const ignoreErrors =
  (...codes) =>
  (error) => {
    if (!codes.includes(error.code)) throw error;
  };

/** Everything under `root` as relative paths, each directory before its contents. */
const listEntries = async (root, directory = '') => {
  // A concurrent build may remove a stale directory while it's being listed.
  const children =
    (await readdir(path.join(root, directory), { withFileTypes: true }).catch(
      ignoreErrors('ENOENT'),
    )) ?? [];

  const entries = [];
  for (const child of children) {
    const name = path.join(directory, child.name);
    const isDirectory = child.isDirectory();
    entries.push({ name, isDirectory });
    if (isDirectory) entries.push(...(await listEntries(root, name)));
  }
  return entries;
};

const hasSameContents = async (source, target) => {
  const current = await readFile(target).catch(ignoreErrors('ENOENT'));
  return current !== undefined && current.equals(await readFile(source));
};

const replaceFile = async (source, target, retries = 10) => {
  try {
    await rename(source, target);
  } catch (error) {
    // Windows refuses to replace a file while another process has it open.
    const isLocked = ['EACCES', 'EBUSY', 'EPERM'].includes(error.code);
    if (!isLocked || retries === 0) throw error;
    await sleep(50);
    await replaceFile(source, target, retries - 1);
  }
};

const stageOutput = async (stagingRoot) => {
  const generatedRoot = path.join(stagingRoot, 'convex/_generated');

  await cp(
    path.join(convexAppDist, 'convex'),
    path.join(stagingRoot, 'convex'),
    {
      recursive: true,
    },
  );

  await mkdir(generatedRoot, { recursive: true });
  for (const filename of ['api.d.ts', 'api.js', 'dataModel.d.ts']) {
    await copyFile(
      path.join(convexAppRoot, 'convex/_generated', filename),
      path.join(generatedRoot, filename),
    );
  }

  await writeFile(path.join(stagingRoot, 'index.js'), buildIndexJs);
  await writeFile(path.join(stagingRoot, 'index.d.ts'), buildIndexDts);
  await writeFile(path.join(generatedRoot, 'dataModel.js'), buildDataModelJs);
};

const syncOutput = async (stagingRoot) => {
  const stagedEntries = await listEntries(stagingRoot);

  await mkdir(outputRoot, { recursive: true });
  for (const { name, isDirectory } of stagedEntries) {
    const source = path.join(stagingRoot, name);
    const target = path.join(outputRoot, name);

    if (isDirectory) {
      await mkdir(target, { recursive: true });
    } else if (!(await hasSameContents(source, target))) {
      await replaceFile(source, target);
    }
  }

  const expected = new Set(stagedEntries.map(({ name }) => name));
  const stale = (await listEntries(outputRoot)).filter(
    ({ name }) => !expected.has(name),
  );
  // Reversed so a directory is already empty when it's removed.
  for (const { name, isDirectory } of stale.reverse()) {
    const target = path.join(outputRoot, name);

    if (isDirectory) {
      await rmdir(target).catch(ignoreErrors('ENOENT', 'ENOTEMPTY'));
    } else {
      await rm(target, { force: true });
    }
  }
};

// Dev servers read `dist` while this runs, and several builds can run at once.
// Each build stages its output in its own directory outside `dist`, then renames
// only the changed files into place. Readers never see a missing or partial file,
// a failed build leaves `dist` alone, and unchanged files don't cause reloads.
await mkdir(stagingParent, { recursive: true });
const stagingRoot = await mkdtemp(path.join(stagingParent, 'build-'));
try {
  await stageOutput(stagingRoot);
  await syncOutput(stagingRoot);
} finally {
  await rm(stagingRoot, { recursive: true, force: true });
}
