// No Nest decorators, so the spec can run this file on Node's type stripping.
import z from 'zod';

import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

/** An image is passed as a local file the worker has already downloaded. */
export type EmbedderInput =
  { type: 'text'; content: string } | { type: 'image'; path: string };

export type EmbedderRequest = {
  inputs: EmbedderInput[];
  instruction?: string;
  dimensions?: number;
};

export type EmbedderEmbedding = {
  /** Base64 little-endian float32, L2-normalized. */
  vector: string;
  tokens: number;
  truncated: boolean;
};

/** An input the embedder couldn't embed: an image that won't decode, or has too many pixels. */
export type EmbedderFailure = {
  error: { code: 'decode_failed' | 'too_large'; message: string };
};

export type EmbedderInputType = EmbedderInput['type'];

export type EmbedderLogger = {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
};

/** The embedder exited, was restarted, or stopped answering while handling the request. Retrying can work. */
export class EmbedderUnavailableError extends Error {
  override readonly name = 'EmbedderUnavailableError';
}

/** The embedder answered the request with an error. */
export class EmbedderRequestError extends Error {
  override readonly name = 'EmbedderRequestError';
}

export type EmbedderProcessOptions = {
  command: string;
  args: string[];
  logger: EmbedderLogger;
  /** How long loading the model may take. */
  readyTimeoutMs?: number;
  /** How long one request may take before the embedder is assumed stuck and restarted. */
  requestTimeoutMs?: number;
  /** The wait before each restart attempt; `attempt` counts from 0 and resets once one succeeds. */
  restartDelayMs?: (attempt: number) => number;
};

type Ready = { dimensions: number; inputTypes: EmbedderInputType[] };

type Pending = {
  resolve: (embeddings: (EmbedderEmbedding | EmbedderFailure)[]) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  inputCount: number;
};

const messageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    dimensions: z.number().int(),
    inputTypes: z.array(z.enum(['text', 'image'])),
  }),
  z.object({
    type: z.literal('result'),
    id: z.string(),
    embeddings: z.array(
      z.union([
        z.object({
          vector: z.string(),
          tokens: z.number().int(),
          truncated: z.boolean(),
        }),
        z.object({
          error: z.object({
            code: z.enum(['decode_failed', 'too_large']),
            message: z.string(),
          }),
        }),
      ]),
    ),
  }),
  // No ID when the embedder couldn't read the request it failed.
  z.object({
    type: z.literal('error'),
    id: z.string().nullable(),
    message: z.string(),
  }),
]);
type Message = z.infer<typeof messageSchema>;

/**
 * Runs the embedder (platform/embeddings/embedder) as a long-lived child, so its model is loaded
 * once rather than per job, and restarts it if it exits.
 *
 * Requests go to its stdin and responses come back on fd 3, one JSON object per line. Its stdout
 * and stderr are only logged, so whatever a Python library prints can't be mistaken for a response.
 */
export class EmbedderProcess {
  /** The running embedder; unset as soon as it's known to be going away. */
  private child?: ChildProcess;
  /** Kills the running embedder and starts a new one, e.g. when it stops answering. */
  private retire?: (reason: string) => void;
  private ready?: Promise<Ready>;
  private readonly pending = new Map<string, Pending>();
  private nextId = 0;
  private restartAttempt = 0;
  private stopped = false;
  /** Aborted by `stop()`, to end waits for a restart that may never succeed. */
  private readonly stopping = new AbortController();
  /** Requests sent to the embedder and not yet answered, which `stop()` lets finish. */
  private readonly inFlight = new Set<Promise<unknown>>();

  private readonly readyTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly restartDelayMs: (attempt: number) => number;

  private readonly options: EmbedderProcessOptions;

  constructor(options: EmbedderProcessOptions) {
    this.options = options;
    this.readyTimeoutMs = options.readyTimeoutMs ?? 5 * 60 * 1000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 5 * 60 * 1000;
    this.restartDelayMs =
      options.restartDelayMs ??
      ((attempt) => Math.min(1000 * 2 ** attempt, 60 * 1000));
  }

  /**
   * Starts the embedder and resolves once its model is loaded and warmed up. Rejects if it exits
   * or times out first: a broken install should fail the worker's boot, so this isn't retried.
   */
  public start(): Promise<Ready> {
    if (this.ready) throw new Error('The embedder was already started');
    this.ready = this.spawn();
    return this.ready;
  }

  /**
   * Embeds `request.inputs`, in order; an input it couldn't embed comes back as an
   * `EmbedderFailure` in its place. While the embedder is restarting this waits for it, so jobs
   * stay queued rather than burning through their attempts, until `stop()`.
   */
  public async embed(
    request: EmbedderRequest,
  ): Promise<(EmbedderEmbedding | EmbedderFailure)[]> {
    let child: ChildProcess | undefined;
    for (;;) {
      const ready = this.ready;
      if (!ready) throw new Error("The embedder hasn't been started");
      if (this.stopped) {
        throw new EmbedderUnavailableError('The embedder was stopped');
      }
      await untilStopped(ready, this.stopping.signal);
      child = this.child;
      if (child) break;
      // It went away while we waited; if a restart has begun, wait for that one instead.
      if (this.ready === ready) {
        throw new EmbedderUnavailableError('The embedder exited');
      }
    }
    // stop() may have begun while this one was resuming; it only waits for requests already sent.
    if (this.stopped) {
      throw new EmbedderUnavailableError('The embedder was stopped');
    }
    const stdin = child.stdin;
    const retire = this.retire;

    const id = String(this.nextId++);
    const answer = new Promise<(EmbedderEmbedding | EmbedderFailure)[]>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(
            new EmbedderUnavailableError(
              `The embedder didn't answer within ${this.requestTimeoutMs}ms; restarting it`,
            ),
          );
          retire?.(`didn't answer within ${this.requestTimeoutMs}ms`);
        }, this.requestTimeoutMs);
        this.pending.set(id, {
          resolve,
          reject,
          timer,
          inputCount: request.inputs.length,
        });
        stdin?.write(JSON.stringify({ id, ...request }) + '\n');
      },
    );
    this.inFlight.add(answer);
    const settled = () => this.inFlight.delete(answer);
    answer.then(settled, settled);
    return answer;
  }

  /**
   * Stops the embedder. Requests waiting for a restart fail straight away, and no more are taken;
   * requests it's already working on are answered first (each is bounded by `requestTimeoutMs`).
   * Then it exits once its stdin closes, or is killed after `timeoutMs`.
   */
  public async stop(timeoutMs = 10_000): Promise<void> {
    this.stopped = true;
    this.stopping.abort();
    await Promise.allSettled(this.inFlight);

    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;

    const exited = new Promise<void>((resolve) =>
      child.once('exit', () => resolve()),
    );
    child.stdin?.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    await exited;
    clearTimeout(timer);
  }

  private spawn(): Promise<Ready> {
    const { command, args, logger } = this.options;
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    // Writing to a child that just died fails with EPIPE; its 'exit' already fails the requests.
    child.stdin?.on('error', () => undefined);

    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) =>
        logger.log(line),
      );
    }
    if (child.stderr) {
      createInterface({ input: child.stderr }).on('line', (line) =>
        logger.warn(line),
      );
    }

    return new Promise((resolve, reject) => {
      let isReady = false;
      let gone = false;

      const readyTimer = setTimeout(() => {
        reject(
          new Error(
            `The embedder wasn't ready within ${this.readyTimeoutMs}ms`,
          ),
        );
        child.kill('SIGKILL');
      }, this.readyTimeoutMs);

      const responses = child.stdio[3];
      if (!(responses instanceof Readable)) {
        throw new Error("The embedder's response pipe wasn't opened");
      }
      createInterface({ input: responses }).on('line', (line) => {
        const message = parseMessage(line);
        if (!message) {
          logger.error(
            `Unreadable message from the embedder: ${line.slice(0, 200)}`,
          );
          return;
        }
        if (message.type === 'ready') {
          isReady = true;
          this.restartAttempt = 0;
          clearTimeout(readyTimer);
          resolve({
            dimensions: message.dimensions,
            inputTypes: message.inputTypes,
          });
          return;
        }
        this.settle(message);
      });

      // A command that can't be spawned emits 'error' and maybe 'exit'; one that dies emits 'exit'.
      const onGone = (reason: string) => {
        if (gone) return;
        gone = true;
        clearTimeout(readyTimer);
        if (this.child === child) {
          this.child = undefined;
          this.retire = undefined;
        }

        const error = new EmbedderUnavailableError(`The embedder ${reason}`);
        for (const pending of this.pending.values()) {
          clearTimeout(pending.timer);
          pending.reject(error);
        }
        this.pending.clear();

        if (!isReady) {
          reject(error);
        } else if (!this.stopped) {
          logger.error(`The embedder ${reason}`);
          this.restart();
        }
      };
      this.retire = (reason) => {
        onGone(reason);
        child.kill('SIGKILL');
      };
      child.once('error', (error) =>
        onGone(`couldn't be started: ${error.message}`),
      );
      child.once('exit', (code, signal) =>
        onGone(signal ? `was killed (${signal})` : `exited with code ${code}`),
      );
    });
  }

  /** Respawns the embedder, retrying with backoff until it's ready again. */
  private restart() {
    this.ready = (async () => {
      for (;;) {
        const delay = this.restartDelayMs(this.restartAttempt++);
        this.options.logger.warn(`Restarting the embedder in ${delay}ms`);
        await untilStopped(
          new Promise((resolve) => setTimeout(resolve, delay)),
          this.stopping.signal,
        );
        if (this.stopped) {
          throw new EmbedderUnavailableError('The embedder was stopped');
        }
        try {
          const ready = await this.spawn();
          this.options.logger.log('The embedder restarted');
          return ready;
        } catch (error) {
          this.options.logger.error(
            `The embedder failed to restart: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    })();
    // embed() awaits it; without a caller, a rejection (only from stop()) isn't an error.
    this.ready.catch(() => undefined);
  }

  private settle(message: Exclude<Message, { type: 'ready' }>) {
    const { id } = message;
    const pending = id === null ? undefined : this.pending.get(id);
    if (id === null || !pending) {
      // No request to fail: one it couldn't parse, or one that already timed out.
      this.options.logger.error(
        message.type === 'error'
          ? `The embedder failed a request: ${message.message}`
          : `The embedder answered request ${message.id}, which isn't waiting`,
      );
      return;
    }
    this.pending.delete(id);
    clearTimeout(pending.timer);

    if (message.type === 'error') {
      pending.reject(new EmbedderRequestError(message.message));
    } else if (message.embeddings.length !== pending.inputCount) {
      pending.reject(
        new EmbedderRequestError(
          `The embedder returned ${message.embeddings.length} embeddings for ${pending.inputCount} inputs`,
        ),
      );
    } else {
      pending.resolve(message.embeddings);
    }
  }
}

function parseMessage(line: string): Message | undefined {
  try {
    const parsed = messageSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Settles like `promise`, or rejects once `signal` aborts (when the embedder is stopped). */
function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(
      new EmbedderUnavailableError('The embedder was stopped'),
    );
  }
  return new Promise((resolve, reject) => {
    const onAbort = () =>
      reject(new EmbedderUnavailableError('The embedder was stopped'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}
