import { type ChildProcess, spawn } from 'node:child_process';

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Gets each chunk of stdout and stderr as it arrives, instead of only collecting it. */
  onOutput?: (chunk: string) => void;
  /** Called with the child as soon as it's spawned, e.g. to stop it if the stack stops. */
  onSpawn?: (child: ChildProcess) => void;
  /** In its own process group, so stopping it also stops whatever it started. */
  detached?: boolean;
}

export class ExecError extends Error {
  constructor(
    readonly command: string,
    readonly code: number | null,
    readonly output: string,
  ) {
    super(
      `\`${command}\` exited with ${code ?? 'a signal'}` +
        (output.trim() ? `:\n${output.trim()}` : ''),
    );
  }
}

/** Runs a command to completion and returns its trimmed stdout; throws ExecError if it fails. */
export function exec(
  command: string,
  args: string[],
  { cwd, env, onOutput, onSpawn, detached = false }: ExecOptions = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    onSpawn?.(child);

    let stdout = '';
    let combined = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      combined += chunk;
      onOutput?.(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      combined += chunk;
      onOutput?.(chunk);
    });

    const display = [command, ...args].join(' ');
    child.once('error', (error) => reject(error));
    child.once('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new ExecError(display, code, onOutput ? '' : combined));
    });
  });
}
