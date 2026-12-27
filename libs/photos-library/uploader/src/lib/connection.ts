import { ORPCError } from '@orpc/client';

import { setTimeout as sleep } from 'node:timers/promises';

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_EVERY_MS = 5_000;
const RETRIES = 3;

/**
 * Whether the service and the storage can be reached. After a failed request, `check` asks them
 * both. If either doesn't answer, everything waits until they do, so a dropped connection pauses a
 * run instead of failing its files. If both answer, the failure was the request's own.
 */
export class Connection {
  private storageUrl: string | undefined;
  private checking: Promise<void> | undefined;
  private back: Promise<void> | undefined;

  constructor(
    private readonly serviceUrl: string,
    private readonly onChange: (offline: boolean) => void = () => undefined,
    private readonly probeEveryMs = PROBE_EVERY_MS,
  ) {}

  get offline(): boolean {
    return this.back !== undefined;
  }

  /** Where files go, which is only known from the URLs the service signs. */
  usesStorage(url: string): void {
    this.storageUrl = new URL(url).origin;
  }

  async check(): Promise<void> {
    if (this.back) return;
    this.checking ??= this.reachable()
      .then((reachable) => {
        if (reachable) return;
        this.back = this.waitUntilBack();
        this.onChange(true);
      })
      .finally(() => {
        this.checking = undefined;
      });
    await this.checking;
  }

  /** Resolves once everything can be reached (at once if it can now), or rejects on `signal`. */
  async whenOnline(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (!this.back) return;
    let stop: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
    });
    try {
      await Promise.race([this.back, aborted]);
    } finally {
      if (stop) signal.removeEventListener('abort', stop);
    }
  }

  /**
   * Makes a request that's safe to send again, waiting out an outage, and trying a few times if the
   * failure was the request's own.
   */
  async retry<T>(request: () => Promise<T>): Promise<T> {
    for (let failures = 0; ;) {
      try {
        return await request();
      } catch (error) {
        if (error instanceof ORPCError && error.status < 500) throw error;
        if (this.back) {
          await this.back;
          continue;
        }
        failures++;
        if (failures > RETRIES) throw error;
        await sleep(this.probeEveryMs / 5);
      }
    }
  }

  private async waitUntilBack(): Promise<void> {
    do {
      await sleep(this.probeEveryMs);
    } while (!(await this.reachable()));
    this.back = undefined;
    this.onChange(false);
  }

  private async reachable(): Promise<boolean> {
    const urls = [`${this.serviceUrl}/api/health`];
    // Storage refuses an unsigned request, but that's an answer.
    if (this.storageUrl) urls.push(this.storageUrl);
    const answers = await Promise.all(urls.map(answered));
    return answers.every(Boolean);
  }
}

/** A 5xx is a proxy saying that what's behind it isn't there. */
async function answered(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'manual',
    });
    await response.body?.cancel();
    return response.status < 500;
  } catch {
    return false;
  }
}
