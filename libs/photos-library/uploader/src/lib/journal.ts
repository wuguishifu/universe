import { z } from 'zod';

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { UploadStatus } from '@libs/photos-library-contracts';

import type { SourceFile } from './scan';

const recordSchema = z.object({
  path: z.string(),
  size: z.number(),
  mtimeMs: z.number(),
  /**
   * - `sent`: all up; the service hasn't been heard to finish it.
   * - `ready`, `duplicate`: in the album, by this upload or another.
   * - `removed`: it was in the album, and someone deleted it. It isn't sent again.
   * - `failed`: not in the album. The next run sends it again.
   */
  state: z.enum(['sent', 'ready', 'duplicate', 'removed', 'failed']),
  uploadId: z.string().optional(),
  error: z.string().optional(),
});
export type JournalRecord = z.infer<typeof recordSchema>;

/**
 * What's happened to each file sent to an album, so a run picks up where the last one stopped. It's
 * only ever appended to, a line per change, and a file's last line counts: a run that dies loses
 * at most the line it was writing.
 */
export class Journal {
  private readonly records = new Map<string, JournalRecord>();

  constructor(private readonly file: string) {
    if (!existsSync(file)) return;
    const text = readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      const record = parseRecord(line);
      if (record) this.records.set(record.path, record);
    }
    // So the next line doesn't join one that was cut off.
    if (text !== '' && !text.endsWith('\n')) appendFileSync(file, '\n');
  }

  all(): JournalRecord[] {
    return [...this.records.values()];
  }

  /** Whether the album has the file, as far as is known. A file that's changed since is new. */
  has({ path, size, mtimeMs }: SourceFile): boolean {
    const record = this.records.get(path);
    return (
      record !== undefined &&
      record.state !== 'failed' &&
      record.size === size &&
      record.mtimeMs === mtimeMs
    );
  }

  add(record: JournalRecord): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    appendFileSync(this.file, `${JSON.stringify(record)}\n`);
    this.records.set(record.path, record);
  }
}

function parseRecord(line: string): JournalRecord | null {
  if (line === '') return null;
  try {
    return recordSchema.parse(JSON.parse(line));
  } catch {
    return null;
  }
}

/** A sent file's record once its upload is over, or null while it isn't. */
export function settle(
  record: JournalRecord,
  status: UploadStatus | undefined,
): JournalRecord | null {
  // The service no longer knows the upload. Sending it again is safe: an album takes a file once.
  if (!status) return { ...record, state: 'failed', error: 'Upload not found' };
  switch (status.state) {
    case 'processing':
      return null;
    case 'ready':
    case 'duplicate':
      return { ...record, state: status.state };
    case 'uploading':
    case 'aborted':
      return { ...record, state: 'failed', error: 'Upload not finished' };
    case 'failed':
      // Its item is in the album, and reprocessing can still list it: sending it again can't.
      if (status.stage === 'processing') return null;
      // What the service says of an upload whose item is gone.
      if (status.error === 'Removed') return { ...record, state: 'removed' };
      return { ...record, state: 'failed', error: status.error };
  }
}
