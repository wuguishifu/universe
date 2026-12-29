'use client';

import { useEffect } from 'react';

import { useLocalCuts } from '../local/queries';
import {
  localCutsFor,
  localCutsMatching,
  withLocalCounts,
} from '../local/view';
import { useClipperLocal } from '../providers/clipper-local-provider';
import { useClipperUi } from '../providers/clipper-ui-provider';
import { CloudUnavailable } from '../service/cloud-unavailable';
import { ServiceErrorState } from '../service/service-error-state';

import { ClipGrid, ClipGridSkeleton } from './clip-grid';
import { useLibraryFilters, useLibraryPage } from './queries';
import { libraryHref, normalizeView, parseLibraryView } from './view';

/**
 * The signed-in user's clips, a page at a time (`?page=`), by recording time (`?sort=oldest`, or
 * newest first), of one game (`?game=`) and/or category (`?category=`) or all of them, or only the
 * new ones (`?new=1`), as the URL's query string says. A view that can't be shown (a category that isn't one, a page past the
 * end) is swapped for the nearest one that can.
 *
 * With a local source (see ClipperLocalProvider), the cuts on this device of the view's game and
 * category come first on its first page (a search covers only uploaded clips), each marked as on
 * this device and the uploaded ones as uploaded, and they're still listed when the service can't
 * be reached, the device is offline, or nobody's signed in.
 */
export function Library() {
  const { routes, useNavigate, useSearchParams } = useClipperUi();
  const navigate = useNavigate();
  const view = parseLibraryView(useSearchParams());
  const query = normalizeView(view);
  const page = useLibraryPage(query);
  const filters = useLibraryFilters(query);
  const hasLocal = useClipperLocal() !== null;
  const localCuts = useLocalCuts();

  // The last view's page count says nothing about this one's, so it waits for its own.
  const pageCount = page.isPlaceholderData ? undefined : page.data?.pageCount;
  const current = libraryHref(routes.library, view);
  const shown = libraryHref(routes.library, normalizeView(view, pageCount));
  useEffect(() => {
    if (shown !== current) navigate(shown, { replace: true });
  }, [shown, current, navigate]);

  // Only a view that never loaded shows the error: a background refetch that fails (on focus,
  // say) keeps the clips that are already showing.
  if (!hasLocal) {
    if (page.data === undefined) {
      return page.isError ? (
        <ServiceErrorState
          error={page.error}
          title="Couldn't load your clips"
          onRetry={() => void page.refetch()}
        />
      ) : (
        <ClipGridSkeleton />
      );
    }
    return (
      <ClipGrid
        view={query}
        library={page.data}
        filters={filters.data ?? null}
        pending={page.isPlaceholderData}
        onExpired={() => void page.refetch({ cancelRefetch: false })}
      />
    );
  }

  // Failed, or waiting for the network to come back (react-query pauses while offline).
  const cloudStuck =
    page.data === undefined && (page.isError || page.fetchStatus === 'paused');
  // A device that couldn't list its cuts lists none, rather than hiding the cloud's; a later
  // listing that fails keeps the cuts already shown, as the cloud's page does.
  const onDevice = localCuts.data ?? (localCuts.isError ? [] : undefined);
  if ((page.data === undefined && !cloudStuck) || onDevice === undefined) {
    return <ClipGridSkeleton />;
  }
  const local = localCutsFor(onDevice, query);
  return (
    <ClipGrid
      view={query}
      library={page.data ?? { total: 0, pageCount: 0, cuts: [] }}
      // Counted in once the service's filters are here: while they load, the device's alone would
      // look like every game there is. Only when the service's cuts aren't shown at all (it can't
      // be reached) are the device's counts the whole list.
      filters={
        filters.data !== undefined || cloudStuck
          ? withLocalCounts(filters.data ?? null, onDevice, query)
          : null
      }
      pending={page.isPlaceholderData}
      onExpired={() => void page.refetch({ cancelRefetch: false })}
      localCuts={local}
      localTotal={localCutsMatching(onDevice, query).length}
      notice={
        cloudStuck && (
          <CloudUnavailable
            what="the clips you uploaded"
            error={page.error}
            onRetry={() => void page.refetch()}
          />
        )
      }
    />
  );
}
