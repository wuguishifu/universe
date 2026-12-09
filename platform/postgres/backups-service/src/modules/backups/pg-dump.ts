import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';

import { runProcess } from '@libs/nest-core';

export class PgDumpError extends Error {
  override readonly name = 'PgDumpError';
}

export type PgDump = {
  /**
   * The archive as pg_dump writes it. It only ends once pg_dump has exited cleanly; if pg_dump
   * fails, it errors instead, so whatever's reading it never sees a truncated dump as complete.
   */
  body: Transform;
  /** Resolves once `body` has been read to the end. */
  done: Promise<{ sizeBytes: number; sha256: string }>;
  /** Why pg_dump failed, once it has. */
  failure: () => Error | undefined;
};

/** `pg_dump --version`, e.g. "pg_dump (PostgreSQL) 18.1". */
export async function pgDumpVersion(pgDumpPath: string): Promise<string> {
  return (
    await runProcess(pgDumpPath, ['--version'], { timeoutMs: 10_000 })
  ).trim();
}

/**
 * Starts pg_dump writing to stdout. Connection settings go in through `env` (libpq variables), so
 * the password isn't in its arguments. Destroying `body` before it ends kills pg_dump.
 */
export function startPgDump({
  pgDumpPath,
  args,
  env,
  timeoutMs,
}: {
  pgDumpPath: string;
  args: string[];
  env: Record<string, string>;
  timeoutMs: number;
}): PgDump {
  const child = spawn(pgDumpPath, args, {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-4000);
  });

  let failure: Error | undefined;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);

  const exited = new Promise<void>((resolve, reject) => {
    const fail = (error: Error) => {
      failure ??= error;
      reject(failure);
    };
    child.once('error', (error) => {
      clearTimeout(timer);
      fail(new PgDumpError(`Couldn't start ${pgDumpPath}: ${error.message}`));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const tail = stderr.trim().split('\n').slice(-5).join('\n');
      const reason = timedOut
        ? `timed out after ${Math.round(timeoutMs / 60_000)} minutes`
        : `exited with ${code ?? signal}`;
      fail(new PgDumpError(`pg_dump ${reason}${tail ? `: ${tail}` : ''}`));
    });
  });
  // Seen through `body` and `done`; this only keeps it from counting as unhandled.
  exited.catch(() => undefined);

  const hash = createHash('sha256');
  let sizeBytes = 0;
  let resolveDone: (result: { sizeBytes: number; sha256: string }) => void;
  let rejectDone: (error: Error) => void;
  const done = new Promise<{ sizeBytes: number; sha256: string }>(
    (resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    },
  );
  done.catch(() => undefined);

  const body = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      sizeBytes += chunk.length;
      callback(null, chunk);
    },
    // stdout has ended; hold the end back until pg_dump says whether it finished.
    flush(callback) {
      exited.then(
        () => {
          resolveDone({ sizeBytes, sha256: hash.digest('hex') });
          callback();
        },
        (error: Error) => {
          rejectDone(error);
          callback(error);
        },
      );
    },
  });
  body.once('close', () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  });
  child.stdout.on('error', (error) => body.destroy(error));
  child.stdout.pipe(body);

  return { body, done, failure: () => failure };
}
