import {
  copyFile,
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
const tmpRoot = path.join(packageRoot, 'tmp');
const stagingRoot = path.join(tmpRoot, 'staging');
const lockPath = path.join(tmpRoot, 'build.lock');
const lockTimeoutMs = 60_000;

const buildIndexJs = `export { api, internal, components } from './convex/_generated/api.js';
`;

const buildIndexDts = `export { api, internal, components } from './convex/_generated/api.js';
export type * from './convex/_generated/dataModel.js';
`;

const buildDataModelJs = `export {};
`;

/**
 * Waits for any other build to finish, then holds the lock until it's closed.
 * SQLite is used only for its file lock, which the OS releases if a build dies.
 */
const acquireLock = () => {
  const lock = new DatabaseSync(lockPath, { timeout: lockTimeoutMs });
  lock.exec('BEGIN EXCLUSIVE');
  return lock;
};

/** Everything under `root` as relative paths, each directory before its contents. */
const listEntries = async (root, directory = '') => {
  const children = await readdir(path.join(root, directory), {
    withFileTypes: true,
  });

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
  const current = await readFile(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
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

const stageOutput = async () => {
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

const syncOutput = async () => {
  const stagedEntries = await listEntries(stagingRoot);
  const staged = new Map(
    stagedEntries.map(({ name, isDirectory }) => [name, isDirectory]),
  );
  const stagedLowerCase = new Set(
    stagedEntries.map(({ name }) => name.toLowerCase()),
  );

  await mkdir(outputRoot, { recursive: true });
  // Remove what can't be updated in place: a file where a directory should be (or
  // the reverse), and a name that differs only in case. On a case-insensitive
  // filesystem the old name is the same file as the new one, so removing it as
  // stale afterwards would delete the new output.
  for (const { name, isDirectory } of await listEntries(outputRoot)) {
    const clashes = staged.has(name)
      ? staged.get(name) !== isDirectory
      : stagedLowerCase.has(name.toLowerCase());
    if (clashes) {
      await rm(path.join(outputRoot, name), { recursive: true, force: true });
    }
  }

  for (const { name, isDirectory } of stagedEntries) {
    const source = path.join(stagingRoot, name);
    const target = path.join(outputRoot, name);

    if (isDirectory) {
      await mkdir(target, { recursive: true });
    } else if (!(await hasSameContents(source, target))) {
      await replaceFile(source, target);
    }
  }

  const stale = (await listEntries(outputRoot)).filter(
    ({ name }) => !staged.has(name),
  );
  for (const { name } of stale) {
    await rm(path.join(outputRoot, name), { recursive: true, force: true });
  }
};

// Dev servers read `dist` while this runs, so output is staged outside it and only
// the changed files are renamed into place. Readers never see a partial file, and
// unchanged files don't cause reloads. A build that fails while staging leaves
// `dist` alone. One that fails while syncing can leave a mix of old and new files,
// which the next successful build puts right.
//
// Several builds can run at once. The lock covers staging as well as syncing:
// otherwise a build that staged older sources could overwrite or delete files that
// a newer build has already put in `dist`.
await mkdir(tmpRoot, { recursive: true });
const lock = acquireLock();
try {
  // A build that was killed may have left its staged files behind.
  await rm(stagingRoot, { recursive: true, force: true });
  await stageOutput();
  await syncOutput();
} finally {
  await rm(stagingRoot, { recursive: true, force: true });
  lock.close();
}
