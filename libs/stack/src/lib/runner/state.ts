import { z } from 'zod';

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const stackStateSchema = z.object({
  runnerPid: z.number().int(),
  composeProject: z.string(),
  /** Leaders of the process groups the runner started. */
  groups: z.array(z.number().int()),
});

/**
 * What a running stack has started, kept on disk so `down` can clean up after a runner that was
 * killed before it could stop everything itself.
 */
export type StackState = z.infer<typeof stackStateSchema>;

export class StateFile {
  readonly path: string;

  constructor(readonly dir: string) {
    this.path = join(dir, 'state.json');
  }

  read(): StackState | undefined {
    if (!existsSync(this.path)) return undefined;
    try {
      return stackStateSchema.parse(
        JSON.parse(readFileSync(this.path, 'utf8')),
      );
    } catch {
      return undefined;
    }
  }

  write(state: StackState): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.path, `${JSON.stringify(state, null, 2)}\n`);
  }

  /** Deletes the stack's folder: the state, the compose file and the files it mounted. */
  remove(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
