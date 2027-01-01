import { useCallback, useState } from 'react';

import { useRefreshFavorites } from '@projects/memories-client';

/**
 * A RefreshControl's state for `refetch`. Background refetches (a stale screen, the app coming back)
 * don't show the spinner: only a pull does. It refetches the favorites too, whose hearts or count are on
 * most screens.
 */
export function usePullToRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const refreshFavorites = useRefreshFavorites();
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void Promise.allSettled([refetch(), refreshFavorites()]).then(() =>
      setRefreshing(false),
    );
  }, [refetch, refreshFavorites]);
  return { refreshing, onRefresh };
}
