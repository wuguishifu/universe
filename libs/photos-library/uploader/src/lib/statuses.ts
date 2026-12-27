import {
  MAX_UPLOAD_STATUS_IDS,
  type UploadStatus,
} from '@libs/photos-library-contracts';

import type { Connection } from './connection';
import { type Journal, type JournalRecord, settle } from './journal';
import type { Service } from './service';

export type Summary = {
  /** The journal's files by state. `sent` ones are still being processed, or stuck (`stuck`). */
  counts: Record<JournalRecord['state'], number>;
  failed: { path: string; error: string }[];
  /** In the album, but their processing failed: reprocessing them is the fix. */
  stuck: { path: string; error: string }[];
};

/**
 * Asks the service what became of the files that were sent. With `save` it's kept in the journal,
 * which only the run that holds the lock may do.
 */
export async function checkSent(
  service: Service,
  connection: Connection,
  journal: Journal,
  { save }: { save: boolean },
): Promise<Summary> {
  const ids = [
    ...new Set(
      journal
        .all()
        .flatMap(({ state, uploadId }) =>
          state === 'sent' && uploadId ? [uploadId] : [],
        ),
    ),
  ];
  const statuses = new Map<string, UploadStatus>();
  for (let i = 0; i < ids.length; i += MAX_UPLOAD_STATUS_IDS) {
    const uploadIds = ids.slice(i, i + MAX_UPLOAD_STATUS_IDS);
    const page = await connection.retry(() =>
      service.uploads.statuses({ body: { uploadIds } }),
    );
    for (const status of page) statuses.set(status.uploadId, status);
  }

  const summary: Summary = {
    counts: { sent: 0, ready: 0, duplicate: 0, removed: 0, failed: 0 },
    failed: [],
    stuck: [],
  };
  for (const before of journal.all()) {
    let record = before;
    if (before.state === 'sent') {
      const status = statuses.get(before.uploadId ?? '');
      if (status?.state === 'failed' && status.stage === 'processing') {
        summary.stuck.push({ path: before.path, error: status.error });
      }
      const settled = settle(before, status);
      if (settled) {
        record = settled;
        if (save) journal.add(settled);
      }
    }
    summary.counts[record.state]++;
    if (record.state === 'failed') {
      summary.failed.push({
        path: record.path,
        error: record.error ?? 'Upload failed',
      });
    }
  }
  return summary;
}
