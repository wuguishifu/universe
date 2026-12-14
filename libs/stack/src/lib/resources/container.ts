import type { Port } from '../values';

/** One service in the compose file the runner generates. */
export interface ComposeService {
  image: string;
  entrypoint?: string[];
  command?: string[];
  environment?: Record<string, string>;
  /**
   * Container port → host port, published on 127.0.0.1 only. A container port given as a `Port`
   * is the host port too, for a server that has to be reached at the same address from inside.
   */
  ports: Array<{ container: number | Port; host: Port }>;
  /** Files the runner writes into the stack's folder and mounts read-only. */
  files?: Array<{ name: string; contents: string; mountPath: string }>;
  healthcheck: {
    test: string[];
    interval?: string;
    timeout?: string;
    retries?: number;
    startPeriod?: string;
  };
}

/** What a resource can do once its container is healthy. */
export interface PrepareContext {
  /** Runs a command in the resource's container and returns its trimmed stdout. */
  exec(command: string[]): Promise<string>;
  /** Like exec, but returns whether the command succeeded instead of throwing. */
  succeeds(command: string[]): Promise<boolean>;
  log(message: string): void;
}

/**
 * A data store the stack runs in Docker. It has no named volumes, so `docker compose down
 * --volumes` deletes everything it stored.
 */
export abstract class ContainerResource {
  constructor(
    /** Its service name in the compose file, and its log prefix. */
    readonly name: string,
  ) {}

  abstract compose(): ComposeService;

  /** Runs once ports are picked and before any container starts, e.g. to make keys. */
  async beforeStart(): Promise<void> {
    // most stores need nothing
  }

  /** Gets the store ready to use after its container is healthy: databases, buckets, keys. */
  async prepare(_context: PrepareContext): Promise<void> {
    // most stores need nothing
  }

  /** One line for the summary the runner prints once everything is up. */
  abstract describe(): string;
}
