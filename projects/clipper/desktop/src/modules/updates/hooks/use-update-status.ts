import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  commands,
  onUpdateChanged,
  type UpdateStatus,
} from '../../tauri/lib/commands';

const UPDATE_STATUS_KEY = ['update-status'];

/**
 * Whether there's a newer version of Clipper, and how its download's going: read once, then kept
 * current by Rust's `update-changed` events (src-tauri/src/updater.rs).
 */
export function useUpdateStatus(): UpdateStatus | undefined {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: UPDATE_STATUS_KEY,
    queryFn: commands.getUpdateStatus,
    staleTime: Infinity,
  });
  useEffect(
    () =>
      onUpdateChanged(
        (status) => queryClient.setQueryData(UPDATE_STATUS_KEY, status),
        // Read it again once listening: a change from before then, or while nothing listened,
        // sent no event that this saw.
        () =>
          void queryClient.invalidateQueries({ queryKey: UPDATE_STATUS_KEY }),
      ),
    [queryClient],
  );
  return data;
}

/** Whether there's a newer version, downloaded or not, for the badges on Settings and Update. */
export function useUpdateAvailable(): boolean {
  return useUpdateStatus()?.update != null;
}
