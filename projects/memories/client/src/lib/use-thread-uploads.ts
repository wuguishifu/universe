'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  ServiceRequestError,
  type UploadEntry,
  useUploadStatuses,
} from '@libs/photos-library-client';

import {
  followEntries,
  followStatuses,
  nextToAdd,
  setUploadState,
  type ThreadUpload,
} from './thread-uploads';
import { useAddThreadItems } from './threads';

/** Most uploads asked about at once (`statuses` takes 500). The rest follow as those become items. */
const FOLLOWED = 500;
const TRIES = 4;

/**
 * Adds files uploaded for a thread (`threadUploadPurpose`) to it as they become items. Has to stay
 * mounted for as long as the upload queue does.
 */
export function useThreadUploads(entries: readonly UploadEntry<unknown>[]): {
  /** Whether any are up and not in their thread yet, so leaving would leave them out of it. */
  pending: boolean;
  /** Those that couldn't be added. They're in the library. */
  failed: ThreadUpload[];
  retry: () => void;
  dismiss: () => void;
} {
  const [uploads, setUploads] = useState<readonly ThreadUpload[]>([]);
  useEffect(
    () => setUploads((current) => followEntries(current, entries)),
    [entries],
  );

  const uploadIds = useMemo(
    () =>
      uploads
        .flatMap(({ state, uploadId }) =>
          state === 'sent' && uploadId ? [uploadId] : [],
        )
        .slice(0, FOLLOWED),
    [uploads],
  );
  const { data: statuses } = useUploadStatuses(uploadIds);
  useEffect(() => {
    if (statuses) setUploads((current) => followStatuses(current, statuses));
    // Also when the uploads change: what's newly sent may be in these already.
  }, [statuses, uploadIds]);

  const { mutateAsync: addItems } = useAddThreadItems();
  const next = useMemo(() => nextToAdd(uploads), [uploads]);
  useEffect(() => {
    const [first] = next;
    if (!first) return;
    const keys = new Set(next.map((upload) => upload.key));
    const become = (state: ThreadUpload['state']) =>
      setUploads((current) => setUploadState(current, keys, state));
    become('adding');
    void withTries(() =>
      addItems({
        threadId: first.threadId,
        items: next.flatMap(({ itemId, role }) =>
          itemId ? [{ itemId, role }] : [],
        ),
      }),
    ).then(
      () => become('over'),
      (error: unknown) =>
        // Nothing to tell when the thread was deleted meanwhile.
        become(isStatus(error, 404) ? 'over' : 'failed'),
    );
  }, [next, addItems]);

  const failed = useMemo(
    () => uploads.filter(({ state }) => state === 'failed'),
    [uploads],
  );
  const settle = useCallback(
    (state: ThreadUpload['state']) =>
      setUploads((current) =>
        setUploadState(
          current,
          new Set(
            current.flatMap((u) => (u.state === 'failed' ? [u.key] : [])),
          ),
          state,
        ),
      ),
    [],
  );
  return {
    pending: uploads.some(({ state }) =>
      ['sent', 'item', 'adding'].includes(state),
    ),
    failed,
    retry: useCallback(() => settle('item'), [settle]),
    dismiss: useCallback(() => settle('over'), [settle]),
  };
}

/** Adding twice does nothing more, so it's safe to send again. A 4xx won't go differently. */
async function withTries<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      const refused =
        error instanceof ServiceRequestError && error.status < 500;
      if (refused || tries >= TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** tries));
    }
  }
}

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ServiceRequestError && error.status === status;
}
