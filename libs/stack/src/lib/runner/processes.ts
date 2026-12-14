import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

/** Whether a process group still has a member. */
export function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists but belongs to someone else
    return isPermissionError(error);
  }
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isPermissionError(error);
  }
}

function isPermissionError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EPERM';
}

/** The process's command line, or undefined if it's gone. */
export function commandOf(pid: number): string | undefined {
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], {
      encoding: 'utf8',
    }).trim();
  } catch {
    return undefined;
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    // already gone
  }
}

/**
 * Stops process groups: SIGTERM, then SIGKILL for any group still running after `graceMs`.
 * Each child the stack starts leads its own group, so this reaches everything it started too.
 */
export async function stopGroups(
  pgids: number[],
  graceMs: number,
): Promise<void> {
  const running = pgids.filter(groupAlive);
  for (const pgid of running) signalGroup(pgid, 'SIGTERM');

  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && running.some(groupAlive)) {
    await sleep(100);
  }
  for (const pgid of running.filter(groupAlive)) signalGroup(pgid, 'SIGKILL');
}
