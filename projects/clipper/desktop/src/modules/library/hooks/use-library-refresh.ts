import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { clipperKeys } from '@projects/clipper-ui';

import { useWindowVisible } from '../../tauri/hooks/use-window-visible';
import {
  commands,
  onAccountChanged,
  onResultsChanged,
  type Results,
} from '../../tauri/lib/commands';

/**
 * Keeps what the clipper views loaded current, without polling: the library loads again when the
 * cuts clipper-service has finished change, everything when the window comes back from the tray,
 * and nothing loaded as the last account outlives a sign-in or sign-out. (Focusing the window
 * refetches too; see query-client.ts.)
 */
export function useLibraryRefresh() {
  const queryClient = useQueryClient();
  const visible = useWindowVisible();

  useEffect(
    () =>
      onAccountChanged(
        () => void queryClient.resetQueries({ queryKey: clipperKeys._def }),
      ),
    [queryClient],
  );

  const readyCuts = useRef<string>(undefined);
  useEffect(() => {
    const check = () =>
      commands.getResults().then((results) => {
        const next = readyCutIds(results);
        // The first answer is what the library already loaded with.
        if (readyCuts.current !== undefined && next !== readyCuts.current) {
          void queryClient.invalidateQueries({
            queryKey: clipperKeys.library.queryKey,
          });
        }
        readyCuts.current = next;
      });
    void check();
    return onResultsChanged(() => void check());
  }, [queryClient]);

  const wasVisible = useRef(visible);
  useEffect(() => {
    if (visible && !wasVisible.current) {
      void queryClient.invalidateQueries({ queryKey: clipperKeys._def });
    }
    wasVisible.current = visible;
  }, [visible, queryClient]);
}

/**
 * The cuts of the sent clips that are done, as one string to compare. The results change with
 * every stage a clip goes through, but the library only with the cuts that come out the end.
 */
function readyCutIds(results: Results): string {
  if (results.state !== 'live') return '';
  return Object.values(results.clips)
    .flatMap((clip) =>
      clip.pipeline?.stage === 'ready'
        ? clip.pipeline.cuts.map((cut) => cut.cutId)
        : [],
    )
    .sort()
    .join(',');
}
