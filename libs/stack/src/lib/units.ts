import type { EnvRecord, Port } from './values';

/** When a service counts as started, so services that run `after` it can start. */
export type Readiness =
  /** Something accepts connections on this port. */
  | { tcp: Port }
  /** A GET of this URL answers with a status below 500. */
  | { http: () => string }
  /** A line of its output matches. */
  | { log: RegExp }
  /** As soon as it's spawned. */
  | 'started';

interface NxUnitOptions {
  /**
   * The process's env. It runs once every port is picked, so read ports and resource URLs here.
   * The runner adds `ENVIRONMENT=development`.
   */
  env?: () => EnvRecord;
  configuration?: string;
  /** Extra arguments for `nx run`, e.g. `['--port', '4207']`. */
  args?: () => string[];
}

export interface ServiceOptions extends NxUnitOptions {
  /** Defaults to `serve`. */
  target?: string;
  /** Its log prefix; defaults to the project. */
  name?: string;
  /** The port it listens on, which makes `url` and the default readiness work. */
  port?: Port;
  /** Defaults to `{ tcp: port }` with a port, and `started` without. */
  ready?: Readiness;
  /** Services to wait for before starting this one. */
  after?: Service[];
  /** Values to print in the summary once the stack is up, such as a generated API token. */
  info?: () => Record<string, string>;
  /**
   * Whether the runner builds the project before starting anything (the default). Turn it off
   * for a target that needs no build, or whose `build` isn't for local use, such as a Next app's
   * production build or an EAS build.
   */
  build?: boolean;
}

/** A long-running nx target, such as `serve`, stopped when the stack stops. */
export class Service {
  readonly name: string;
  readonly target: string;
  readonly port: Port | undefined;
  readonly ready: Readiness;

  constructor(
    readonly project: string,
    readonly options: ServiceOptions,
  ) {
    this.name = options.name ?? project;
    this.target = options.target ?? 'serve';
    this.port = options.port;
    this.ready =
      options.ready ?? (options.port ? { tcp: options.port } : 'started');
  }

  get url(): string {
    if (!this.port) throw new Error(`${this.name} has no port`);
    return `http://127.0.0.1:${this.port.value}`;
  }

  /** What a browser on this machine calls it from, e.g. for CORS. */
  get origin(): string {
    if (!this.port) throw new Error(`${this.name} has no port`);
    return `http://localhost:${this.port.value}`;
  }
}

export interface TaskOptions extends NxUnitOptions {
  /** Its log prefix; defaults to `<project>:<target>`. */
  name?: string;
}

/**
 * An nx target that runs to completion once the stores are ready and before any service starts,
 * such as migrations. Tasks run one at a time, in the order they're defined.
 */
export class Task {
  readonly name: string;

  constructor(
    readonly project: string,
    readonly target: string,
    readonly options: TaskOptions,
  ) {
    this.name = options.name ?? `${project}:${target}`;
  }
}

export interface SeedContext {
  log(message: string): void;
  /**
   * Runs an nx target to completion, e.g. a project's own seed script, with its env checked for
   * leaks as a task's is. Its output is shown under the seed's name.
   */
  run(project: string, target: string, options?: TaskOptions): Promise<void>;
}

/** A function the runner calls once every service is ready (`Stack.seed`). */
export interface Seed {
  name: string;
  run(context: SeedContext): Promise<void>;
}
