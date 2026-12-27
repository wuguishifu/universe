/** How far back the speed looks. */
const WINDOW_MS = 30_000;

/** How much has been sent, and how fast. */
export class Progress {
  files = 0;
  private settledBytes = 0;
  private samples: { at: number; sent: number }[];
  private sent = 0;

  constructor(
    private readonly total: { files: number; bytes: number },
    private readonly startedAt = Date.now(),
  ) {
    this.samples = [{ at: startedAt, sent: 0 }];
  }

  /** Bytes on the wire, retries included. */
  onSent(bytes: number): void {
    this.sent += bytes;
  }

  /** Files that are done with, whether or not they had to be sent. */
  settle(files: number, bytes: number): void {
    this.files += files;
    this.settledBytes += bytes;
  }

  /** e.g. "1,204 of 25,000 files, 3.1 of 114.0 GB, 31.2 Mbps, 7h 52m left". */
  line(activeBytes: number, now = Date.now()): string {
    const done = this.settledBytes + activeBytes;
    this.samples.push({ at: now, sent: this.sent });
    // One from before the window is kept: when this is called less often, it's all there is.
    while ((this.samples[1]?.at ?? Infinity) <= now - WINDOW_MS) {
      this.samples.shift();
    }
    const first = this.samples[0];
    const ms = first ? now - first.at : 0;
    const mbps =
      first && ms > 0 ? ((this.sent - first.sent) * 8) / ms / 1e3 : 0;
    const elapsed = now - this.startedAt;
    const left =
      done > 0 && elapsed > WINDOW_MS
        ? `, ${formatSpan(((this.total.bytes - done) / done) * elapsed)} left`
        : '';
    return (
      `${count(this.files)} of ${count(this.total.files)} files, ` +
      `${gigabytes(done)} of ${gigabytes(this.total.bytes)} GB, ` +
      `${mbps.toFixed(1)} Mbps${left}`
    );
  }
}

export function count(n: number): string {
  return n.toLocaleString('en-US');
}

export function gigabytes(bytes: number): string {
  return (bytes / 1e9).toFixed(bytes < 1e8 ? 3 : 1);
}

/** "45s", "12m", "7h 52m". */
export function formatSpan(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
