import { useCallback, useState } from 'react';

/**
 * A RefreshControl's state for `refetch`. Background refetches (a stale screen, the app coming back)
 * don't show the spinner: only a pull does.
 */
export function usePullToRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  }, [refetch]);
  return { refreshing, onRefresh };
}
