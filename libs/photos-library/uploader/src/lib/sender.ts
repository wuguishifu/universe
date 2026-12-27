import type {
  UploadDestination,
  UploadEntry,
  UploadQueue,
} from '@libs/photos-library-client';
import { isSidecar } from '@libs/photos-library-media';

import type { SourceFile, Unit } from './scan';

/** Units in the queue beyond those being sent, so a finished one's place is taken at once. */
const LOOKAHEAD = 2;

type Entry = UploadEntry<SourceFile>;

export type SendResult = {
  /** What failed, to try again. */
  failed: Unit[];
  /** Why it stopped before the end, if it did. */
  stopped?: string;
};

/**
 * Sends units through the queue, which only ever holds a few of them: it copies its entries on
 * every change, which is fine for a browser's tray but not for tens of thousands of files.
 */
export class Sender {
  private pending: Unit[] = [];
  private failed: Unit[] = [];
  private failuresInARow = 0;
  private stopReason: string | undefined;
  private scheduled = false;
  private sending = false;
  private finish: (() => void) | undefined;

  constructor(
    private readonly queue: UploadQueue<SourceFile>,
    private readonly album: UploadDestination,
    private readonly options: {
      concurrency: number;
      /** This many failures in a row isn't about the files: stop. */
      maxFailuresInARow: number;
      onSettled: (entry: Entry) => void;
      /** A sidecar whose still and MOV weren't a Live Photo, so it can't say which it's about. */
      onUnusedSidecar?: (file: SourceFile) => void;
      /** Checked after a failure: a reason not to go on. */
      fatal?: () => string | undefined;
    },
  ) {}

  /** Files waiting, in the queue or not yet. */
  get active(): readonly Entry[] {
    return this.queue.getSnapshot();
  }

  /** Whether there's nothing to stop: it hasn't begun, or it's done. */
  get idle(): boolean {
    return !this.sending;
  }

  async send(units: Unit[]): Promise<SendResult> {
    this.sending = true;
    this.pending = [...units].reverse();
    this.failed = [];
    this.failuresInARow = 0;
    const unsubscribe = this.queue.subscribe(() => this.schedule());
    try {
      await new Promise<void>((resolve) => {
        this.finish = resolve;
        this.step();
      });
    } finally {
      this.sending = false;
      unsubscribe();
    }
    return {
      failed: this.failed,
      ...(this.stopReason === undefined ? {} : { stopped: this.stopReason }),
    };
  }

  /** Starts nothing more, and lets what's being sent finish. */
  stop(reason: string): void {
    this.stopReason ??= reason;
    for (const { key, phase } of this.queue.getSnapshot()) {
      if (phase === 'queued') this.queue.cancel(key);
    }
    this.schedule();
  }

  /** Stops what's being sent too. */
  cancel(reason: string): void {
    this.stop(reason);
    this.queue.cancelAll();
  }

  /** Not from inside the queue's own update: a step changes the queue. */
  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.step();
    });
  }

  private step(): void {
    const settled = this.queue
      .getSnapshot()
      .filter(({ phase }) => phase !== 'queued' && phase !== 'uploading');
    if (settled.length > 0) {
      this.queue.remove(settled.map(({ key }) => key));
      for (const entry of settled) this.settle(entry);
    }
    const { concurrency } = this.options;
    while (
      this.stopReason === undefined &&
      this.queue.getSnapshot().length < concurrency + LOOKAHEAD
    ) {
      const unit = this.pending.pop();
      if (!unit) break;
      this.queue.add(this.album, [...unit.files, ...unit.sidecars]);
    }
    if (this.queue.getSnapshot().length === 0) this.finish?.();
  }

  private settle(entry: Entry): void {
    if (isSidecar(entry.name)) {
      // Its files were sent without it: nothing failed.
      this.options.onUnusedSidecar?.(entry.file);
      return;
    }
    this.options.onSettled(entry);
    if (entry.phase === 'uploaded') this.failuresInARow = 0;
    if (entry.phase !== 'failed') return;
    const { file, motion, sidecar } = entry;
    this.failed.push({
      files: motion ? [file, motion.file] : [file],
      sidecars: [sidecar, motion?.sidecar].filter((s) => s !== undefined),
    });
    this.failuresInARow++;
    const fatal = this.options.fatal?.();
    if (fatal !== undefined) this.stop(fatal);
    else if (this.failuresInARow >= this.options.maxFailuresInARow) {
      this.stop(
        `${this.failuresInARow} files in a row failed, the last with "${entry.error}"`,
      );
    }
  }
}
