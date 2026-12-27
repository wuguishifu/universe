import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Keeps two uploads from running at once, which would send the same files twice. Each writes a file
 * named for its process into `folder`, then looks for others'. So of two that start together, at
 * least one sees the other (both may, and then neither runs), and nobody has to take over a file
 * that someone else may be taking too. Returns what releases it.
 */
export function lock(folder: string): () => void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const own = path.join(folder, String(process.pid));
  writeFileSync(own, '');
  const release = () => rmSync(own, { force: true });
  for (const name of readdirSync(folder)) {
    const pid = Number(name);
    if (pid === process.pid) continue;
    if (isRunning(pid)) {
      release();
      throw new Error(`Another upload is running (process ${pid}).`);
    }
    // Its process died without releasing it.
    rmSync(path.join(folder, name), { force: true });
  }
  return release;
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Someone else's process.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}
