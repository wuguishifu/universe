import { External, type ExternalOptions } from './external';
import type { ContainerResource } from './resources/container';
import { Convex, type ConvexOptions } from './resources/convex';
import { Garage, type GarageOptions } from './resources/garage';
import { Postgres, type PostgresOptions } from './resources/postgres';
import { Redis } from './resources/redis';
import {
  type Seed,
  type SeedContext,
  Service,
  type ServiceOptions,
  Task,
  type TaskOptions,
} from './units';
import { Port, randomToken } from './values';

/**
 * What a stack is made of, collected by its definition and started by the runner: data stores in
 * Docker, then tasks, then services through nx, then seeds.
 */
export class Stack {
  readonly ports: Port[] = [];
  readonly resources: ContainerResource[] = [];
  readonly tasks: Task[] = [];
  readonly services: Service[] = [];
  readonly seeds: Seed[] = [];
  readonly externals: External[] = [];

  constructor(
    readonly name: string,
    /** Where the nx workspace is, e.g. to find tools installed into its `bin/`. */
    readonly workspaceRoot: string,
  ) {}

  /** A host port, picked when the stack starts: `preferred` if it's free, otherwise any. */
  port(preferred?: number): Port {
    const port = new Port(preferred);
    this.ports.push(port);
    return port;
  }

  /** A random token, new on every run, e.g. an API token both ends read. */
  secret(bytes?: number): string {
    return randomToken(bytes);
  }

  /**
   * A key for an outside service that the stack can't make, such as an API key, read from
   * `STACK_<key>` in the root `.env` or the shell (see `External`). Pass it to an app with
   * `external.env()`.
   */
  external<Key extends string>(
    key: Key,
    options: ExternalOptions,
  ): External<Key> {
    const external = new External(key, options);
    this.externals.push(external);
    return external;
  }

  postgres(options?: PostgresOptions & { name?: string }): Postgres {
    return this.addResource(
      new Postgres(options?.name ?? 'postgres', this.port(), options),
    );
  }

  redis(options?: { name?: string }): Redis {
    return this.addResource(new Redis(options?.name ?? 'redis', this.port()));
  }

  garage(options: GarageOptions & { name?: string }): Garage {
    return this.addResource(
      new Garage(options.name ?? 'garage', this.port(), options),
    );
  }

  convex(options?: ConvexOptions & { name?: string }): Convex {
    return this.addResource(
      new Convex(options?.name ?? 'convex', this.port(), this.port(), options),
    );
  }

  /** Runs an nx target to completion before any service starts. */
  run(project: string, target: string, options: TaskOptions = {}): Task {
    const task = new Task(project, target, options);
    this.assertNewName(task.name);
    this.tasks.push(task);
    return task;
  }

  /** Runs a long-running nx target (`serve` by default) until the stack stops. */
  serve(project: string, options: ServiceOptions = {}): Service {
    const service = new Service(project, options);
    this.assertNewName(service.name);
    this.services.push(service);
    return service;
  }

  /**
   * Runs `seed` in the runner once every service is ready, e.g. to make accounts and data through
   * the services' own APIs. Seeds run one at a time, in the order they're defined.
   */
  seed(name: string, run: (context: SeedContext) => Promise<void>): void {
    this.assertNewName(name);
    this.seeds.push({ name, run });
  }

  private addResource<T extends ContainerResource>(resource: T): T {
    this.assertNewName(resource.name);
    this.resources.push(resource);
    return resource;
  }

  private assertNewName(name: string): void {
    const names = [
      ...this.resources.map((r) => r.name),
      ...this.tasks.map((t) => t.name),
      ...this.services.map((s) => s.name),
      ...this.seeds.map((s) => s.name),
    ];
    if (names.includes(name)) {
      throw new Error(`${this.name} already has something named ${name}`);
    }
  }
}

export interface StackDefinition {
  name: string;
  build(stack: Stack): void;
}

/**
 * Declares a stack. Make it the default export of the file the runner is given.
 *
 * @example
 * export default defineStack('memories', (s) => {
 *   const redis = s.redis();
 *   s.serve('ffmpeg-worker', { env: () => redis.env() });
 * });
 */
export function defineStack(
  name: string,
  build: (stack: Stack) => void,
): StackDefinition {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error(
      `Stack names are lowercase letters, digits and dashes: ${name}`,
    );
  }
  return { name, build };
}
